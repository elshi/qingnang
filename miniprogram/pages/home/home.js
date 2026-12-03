const { getCases } = require('../../utils/cases-api');
const { getPrescriptions } = require('../../utils/prescriptions-api');
const { getMeridians } = require('../../utils/meridians-api');
const { getAcupoints } = require('../../utils/acupoints-api');
const { typeTextMap, routeMap } = require('../../utils/search');
const store = require('../../utils/learning-store');

const caseListUrl = '/pages/cases/index/index';
const featuredLimit = 5;
const featuredCaseQueries = [
  { doctor: '张仲景', keyword: '霍乱', portrait: 0 },
  { doctor: '吴鞠通', keyword: '暑温', portrait: 1 },
  { doctor: '叶天士', keyword: '咳嗽', bookname: '临证指南医案', portrait: 2 }
];
const casePortraits = new Map(featuredCaseQueries.map(({ doctor, portrait }) => [doctor, portrait]));
const mortarTile = 6;
const prescriptionThumbnails = new Map([
  ['桂枝汤', 3],
  ['四君子汤', 4],
  ['逍遥散', 5],
  ['度瘴散', mortarTile],
  ['发汗神丹丸', 7],
  ['葛根汤', 8],
  ['桃核承气汤', 9],
  ['旋覆代赭汤', 10],
  ['竹叶石膏汤', 11]
]);

// Tiles in featured-thumbnails.jpg are numbered left to right, four per row.
function thumbnailPosition(index = mortarTile) {
  return `left: ${-(index % 4) * 100}%; top: ${-Math.floor(index / 4) * 100}%`;
}

function searchResult(item, type, title) {
  return {
    id: item.id,
    key: `${type}-${item.id}`,
    typeText: typeTextMap[type],
    route: routeMap[type],
    title,
    summary: item.summary
  };
}

Page({
  data: {
    statusBarHeight: 24,
    navHeight: 44,
    caseListUrl,
    entries: [
      { title: '医案', icon: '/assets/home/catalog-icons/case.png', url: caseListUrl },
      { title: '经方', icon: '/assets/home/catalog-icons/formula.png', url: '/pages/prescriptions/index/index' },
      { title: '经络', icon: '/assets/home/catalog-icons/meridian.png', url: '/pages/meridians/index/index' },
      { title: '最近', icon: '/assets/personal/clock.png', url: '/pages/history/index/index' }
    ],
    featuredCases: [],
    featuredPrescriptions: [],
    prescriptionsLoading: true,
    prescriptionsFailed: false,
    casesLoading: true,
    casesFailed: false,
    keyword: '',
    isSearching: false,
    searchResults: [],
    searchLoading: false,
    searchFailed: false,
    hasMoreCases: false,
    hasMorePrescriptions: false
  },

  onLoad() {
    const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const statusBarHeight = windowInfo.statusBarHeight || 20;
    const capsule = wx.getMenuButtonBoundingClientRect();
    const navHeight = Math.max(44, (capsule.top - statusBarHeight) * 2 + capsule.height);
    this.setData({ statusBarHeight, navHeight });
    this.loadFeaturedCases();
    this.loadFeaturedPrescriptions();
  },

  onShow() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar) tabBar.setData({ selected: 0 });
    store.syncQuietly();
  },

  onUnload() {
    clearTimeout(this.searchTimer);
    this.searchRequest = null;
    this.caseRequest = null;
    this.prescriptionRequest = null;
  },

  async loadFeaturedCases() {
    const request = {};
    this.caseRequest = request;
    this.setData({ casesLoading: true, casesFailed: false });
    const results = await Promise.all([
      ...featuredCaseQueries.map(async ({ portrait, ...query }) => {
        try {
          let data = await getCases({ ...query, page_size: 1 });
          if (!data.items.length) data = await getCases({ doctor: query.doctor, page_size: 1 });
          return { items: data.items.slice(0, 1), failed: false };
        } catch (error) {
          return { items: [], failed: true };
        }
      }),
      getCases({ page_size: featuredLimit }).then(
        data => ({ items: data.items, failed: false }),
        () => ({ items: [], failed: true })
      )
    ]);
    if (request !== this.caseRequest) return;
    const seen = new Set();
    const featuredCases = results.reduce((items, result) => items.concat(result.items), []).filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }).slice(0, featuredLimit).map(item => ({
      id: item.id,
      thumbnailPosition: thumbnailPosition(casePortraits.get(item.doctor)),
      title: item.title,
      source: item.source || item.bookname || '',
      excerpt: item.content_preview || item.summary || ''
    }));
    this.setData({ featuredCases, casesLoading: false, casesFailed: results.some((result) => result.failed) });
  },

  async loadFeaturedPrescriptions() {
    const request = this.prescriptionRequest = {};
    this.setData({ prescriptionsLoading: true, prescriptionsFailed: false });
    try {
      const data = await getPrescriptions({ page_size: featuredLimit });
      if (request !== this.prescriptionRequest) return;
      const featuredPrescriptions = data.items.slice(0, featuredLimit).map(item => ({
        ...item, thumbnailPosition: thumbnailPosition(prescriptionThumbnails.get(item.title))
      }));
      this.setData({ featuredPrescriptions, prescriptionsLoading: false });
    } catch (error) {
      if (request === this.prescriptionRequest) this.setData({ prescriptionsLoading: false, prescriptionsFailed: true });
    }
  },

  openPrescription(event) {
    wx.navigateTo({ url: `${routeMap.prescription}?id=${encodeURIComponent(event.currentTarget.dataset.id)}` });
  },

  openCase(event) {
    wx.navigateTo({ url: `${routeMap.case}?id=${encodeURIComponent(event.currentTarget.dataset.id)}` });
  },

  onKeywordInput(event) {
    this.updateSearch(event.detail.value);
  },

  clearSearch() {
    this.updateSearch('');
  },

  retrySearch() {
    this.updateSearch(this.data.keyword);
  },

  updateSearch(keyword) {
    clearTimeout(this.searchTimer);
    const query = keyword.trim();
    const request = {};
    this.searchRequest = request;

    this.setData({
      keyword,
      isSearching: Boolean(query),
      searchResults: [],
      searchLoading: Boolean(query),
      searchFailed: false,
      hasMoreCases: false,
      hasMorePrescriptions: false
    }, () => wx.pageScrollTo({ scrollTop: 0, duration: 0 }));

    if (query) {
      this.searchTimer = setTimeout(() => this.searchLibrary(query, request), 280);
    }
  },

  async searchLibrary(keyword, request) {
    const [cases, prescriptions, meridians, acupoints] = await Promise.all([
      getCases({ keyword, page_size: 20 }).catch(() => null),
      getPrescriptions({ keyword, page_size: 20 }).catch(() => null),
      getMeridians({ keyword, page_size: 50 }).catch(() => null),
      getAcupoints({ keyword, page_size: 20 }).catch(() => null)
    ]);
    if (request !== this.searchRequest) return;

    const caseResults = cases ? cases.items.map((item) => searchResult(item, 'case', item.title)) : [];
    const prescriptionResults = prescriptions ? prescriptions.items.map((item) => searchResult(item, 'prescription', item.title)) : [];
    const meridianResults = meridians ? meridians.items.map((item) => searchResult(item, 'meridian', item.title)) : [];
    const acupointResults = acupoints ? acupoints.items.map((item) => searchResult(item, 'acupoint', item.title)) : [];
    this.setData({
      searchResults: [...caseResults, ...prescriptionResults, ...meridianResults, ...acupointResults],
      searchLoading: false,
      searchFailed: !cases || !prescriptions || !meridians || !acupoints,
      hasMoreCases: Boolean(cases && cases.has_more),
      hasMorePrescriptions: Boolean(prescriptions && prescriptions.has_more)
    });
  },

  openSearchResult(event) {
    const { id, route } = event.currentTarget.dataset;
    wx.navigateTo({ url: `${route}?id=${encodeURIComponent(id)}` });
  },

  openMoreCases() {
    wx.navigateTo({ url: `${caseListUrl}?keyword=${encodeURIComponent(this.data.keyword.trim())}` });
  },

  openMorePrescriptions() {
    wx.navigateTo({ url: `/pages/prescriptions/index/index?keyword=${encodeURIComponent(this.data.keyword.trim())}` });
  }
});
