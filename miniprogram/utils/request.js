const cloudConfig = require('./cloud-config');
const LOCAL_API = 'http://127.0.0.1:8765';
const LOCAL_ATLAS_API = 'https://localhost:8843';
// Allow time for an idle container to start, even when SDK failures return immediately.
const CLOUD_RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000];
const CLOUD_READ_TIMEOUT = 10000;
const CLOUD_READ_BUDGET = 45000;
const RETRYABLE_STATUS = [502, 503, 504];

function isTemporaryCloudFailure(error) {
  const message = error.errMsg || error.message || '';
  return Number(error.errCode || error.code) === 102002
    || /\b102002\b|timeout|timed\s*out|network|connection|connect\s+fail|socket/i.test(message);
}

function transportError(cause) {
  const message = cause.errMsg || cause.message || '';
  const serviceUnavailable = Number(cause.errCode || cause.code) === 102002 || /\b102002\b/.test(message);
  const error = new Error(serviceUnavailable ? '服务暂时不可用，请稍后重新加载'
    : /timeout|timed\s*out/i.test(message) ? '连接超时，请稍后重新加载'
      : '网络连接失败，请检查网络后重试');
  // Keep SDK diagnostics available without displaying them in the page.
  error.errCode = cause.errCode || cause.code;
  error.errMsg = message;
  error.originalError = cause;
  return error;
}

function isDevelopmentSimulator() {
  return typeof wx.getDeviceInfo === 'function'
    && typeof wx.getAccountInfoSync === 'function'
    && wx.getDeviceInfo().platform === 'devtools'
    && wx.getAccountInfoSync().miniProgram.envVersion === 'develop';
}

function request(options) {
  return new Promise((resolve, reject) => {
    const method = (options.method || 'GET').toUpperCase();
    // Writes may already have reached the server when the connection fails.
    const readOnly = method === 'GET' || method === 'HEAD';
    let retryCount = 0;
    let cloudDeadline;
    const requestOptions = {
      method,
      data: options.data || {},
      success(response) {
        const body = response.data || {};
        if (response.statusCode >= 200 && response.statusCode < 300 && body.code === 0) {
          resolve(body.data);
          return;
        }
        const loginRouteMissing = response.statusCode === 404 && options.path === '/api/personal/session'
          && requestOptions.method === 'POST';
        const message = loginRouteMissing ? '微信登录服务尚未更新（404），请先部署个人中心接口'
          : (body.errors && Object.values(body.errors)[0] && Object.values(body.errors)[0][0]) || body.errorMsg
            || body.message
            || (RETRYABLE_STATUS.includes(response.statusCode) && '服务暂时不可用，请稍后重新加载')
            || `请求失败（${response.statusCode || '未知状态'}）`;
        const error = new Error(message);
        error.status = response.statusCode;
        error.data = body.data;
        reject(error);
      },
      fail(error) {
        reject(transportError(error));
      }
    };

    function retryCloud(finish) {
      const delay = CLOUD_RETRY_DELAYS[retryCount];
      if (!readOnly || delay === undefined || Date.now() + delay >= cloudDeadline) return false;
      retryCount += 1;
      setTimeout(() => {
        // Timers can resume much later after the mini program enters the background.
        if (Date.now() >= cloudDeadline) finish();
        else requestCloud();
      }, delay);
      return true;
    }

    const atlasRead = requestOptions.method === 'GET'
      && /^\/api\/(meridian-atlas|meridians|acupoints)(\/|\?|$)/.test(options.path);
    function requestCloud() {
      if (!wx.cloud || !wx.cloud.callContainer) {
        reject(new Error('当前微信版本不支持云托管请求'));
        return;
      }
      if (cloudDeadline === undefined) cloudDeadline = Date.now() + CLOUD_READ_BUDGET;
      wx.cloud.callContainer({
        ...requestOptions,
        ...(readOnly ? { timeout: Math.max(1, Math.min(CLOUD_READ_TIMEOUT, cloudDeadline - Date.now())) } : {}),
        config: { env: cloudConfig.env },
        path: options.path,
        header: {
          'X-WX-SERVICE': cloudConfig.service,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(options.header || {})
        },
        success(response) {
          if (RETRYABLE_STATUS.includes(response.statusCode)
            && retryCloud(() => requestOptions.success(response))) return;
          if (response.statusCode === 404 && options.path === '/api/meridian-atlas' && !response.data?.errorMsg) {
            const error = new Error('云端尚未提供经络图谱，请联系管理员更新服务');
            error.status = 404;
            error.missingAtlasRoute = true;
            reject(error);
            return;
          }
          if (response.statusCode === 404 && !response.data?.errorMsg && !atlasRead
            && requestOptions.method === 'GET' && options.path.startsWith('/api/') && !options.path.startsWith('/api/personal/')
            && isDevelopmentSimulator()) {
            wx.request({ ...requestOptions, url: LOCAL_API + options.path, header: options.header });
            return;
          }
          requestOptions.success(response);
        },
        fail(error) {
          if (isTemporaryCloudFailure(error) && retryCloud(() => requestOptions.fail(error))) return;
          requestOptions.fail(error);
        }
      });
    }

    if (atlasRead && isDevelopmentSimulator()) {
      const localPreference = typeof wx.getStorageSync === 'function' ? wx.getStorageSync('qingnang.atlas.local') : undefined;
      if (localPreference !== false) {
        wx.request({
          ...requestOptions,
          url: LOCAL_ATLAS_API + options.path,
          timeout: 4000,
          fail: localPreference === true ? requestOptions.fail : requestCloud
        });
        return;
      }
    }
    requestCloud();
  });
}

module.exports = { request };
