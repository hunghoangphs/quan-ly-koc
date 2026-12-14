/* ============================================================================
   Trang Trần — KOC Affiliate Hub (v7.3.0 — GIAI ĐOẠN 2)
   PHÂN HỆ CỬA HÀNG — TÌM KIẾM & PHÂN PHỐI SẢN PHẨM TIKTOK SHOP + TAP
   1. Giao diện lưới Cửa hàng kiểu TikTok Shop (2-4 cột, ảnh lớn, giá, Shop, HH)
   2. Tìm kiếm đa chiều: Tên, Từ khóa, Ngành hàng, Nhu cầu AI, Trend, Bán chạy, Mới, Mùa vụ
   3. Chi tiết SP tại chỗ không mất vị trí cuộn (100% minh bạch, ghi rõ Chưa có dữ liệu)
   4. Bộ lọc 9 tiêu chí Affiliate (HH >10%, Ads >3%, TAP, Free Sample, Giá, KOC...) + 4 kiểu sắp xếp
   5. Tích hợp TAP bắt buộc: Ưu tiên 1 Link TAP → Ưu tiên 2 Link TikTok Shop
   6. AI chấm điểm tiềm năng (0-100), phân tích & gợi ý Top KOC theo 4 trọng số (40/30/20/10) + Hook
   7. Quản lý & phân phối: Lưu kho chung, Gắn 1–nhiều KOC (Link bán vs Mẫu vật lý), 3 trạng thái
   ============================================================================ */
(function () {
  'use strict';

  const FAV_KEY = 'tt_store_personal_favs_v1';
  const TEAM_POT_KEY = 'tt_store_team_potential_v1';

  const state = {
    query: '',
    tab: 'all', // all | bestseller | trending | new | seasonal | favorite | potential | running | stop
    category: '',
    fComm10: false,
    fAds3: false,
    fHasTap: false,
    fFreeSample: false,
    priceRange: '',   // lt100 | 100_300 | 300_500 | gt500
    shopTrust: '',    // high | tap_stable
    competition: '',  // low | medium | high
    targetKocId: '',  // Loc SP phu hop voi 1 KOC cu the
    sortBy: 'score',  // score | comm | sold | price_asc | price_desc
    tapLiveLoading: false,
    tapLiveItems: [],
    tiktokItems: [],
    tiktokLoading: false,
    searchStatus: '',
    tiktokNextPage: '',
    detailItemId: '',
    aiHookLoading: false,
    aiHookText: '',
    aiHookFor: '',
    favIds: loadIdSet(FAV_KEY),
    potentialIds: loadIdSet(TEAM_POT_KEY)
  };
  let tapSearchRequest = 0;

  function clearTapSearch() {
    tapSearchRequest++;
    state.tapLiveLoading = false;
    state.tapLiveItems = [];
    state.tiktokItems = [];
    state.tiktokLoading = false;
    state.searchStatus = '';
    state.tiktokNextPage = '';
  }

  function loadIdSet(key) {
    try {
      const a = JSON.parse(localStorage.getItem(key) || '[]');
      return new Set(Array.isArray(a) ? a : []);
    } catch (_) { return new Set(); }
  }

  function saveIdSet(key, setObj) {
    try { localStorage.setItem(key, JSON.stringify(Array.from(setObj))); } catch (_) {}
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function normVi(s) {
    return String(s || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();
  }

  function fmtMoney(n) {
    const num = Number(n);
    if (!num || isNaN(num) || num <= 0) return '';
    return num.toLocaleString('vi-VN') + 'đ';
  }

  function fmtCompact(n) {
    const num = Number(n);
    if (!num || isNaN(num) || num <= 0) return '';
    if (num >= 1e6) return (Math.round(num / 1e5) / 10) + 'M';
    if (num >= 1e3) return (Math.round(num / 100) / 10) + 'K';
    return String(Math.round(num));
  }

  function noData(tip) {
    return `<span style="color:var(--text-3);font-style:italic" title="${esc(tip || 'Chưa có nguồn dữ liệu xác thực')}">Chưa có dữ liệu</span>`;
  }

  /* --------------------------------------------------------------------------
     AI NATURAL-LANGUAGE CUSTOMER-NEED EXPANSION (THẬT — MAPPING TỪ KHÓA NHU CẦU)
     -------------------------------------------------------------------------- */
  const NEED_SYNONYMS = [
    { match: /tri mun|mun dau|da dau|skincare|duong da|trang da|chong nang/, tokens: ['my pham', 'serum', 'kem', 'mat na', 'sua rua mat', 'chong nang', 'lam dep', 'skincare'] },
    { match: /don bep|nha cua|giat|lau nha|gon nha|giay an|gia dung/, tokens: ['gia dung', 'giay', 'may xay', 'bep', 'nha cua', 'khau', 'hop', 'binh', 'may say'] },
    { match: /qua tet|tet|mua dong|giu am|ao khoac|le hoi|noel/, tokens: ['ao khoac', 'ao gio', 'len', 'ni', 'phao', 'set', 'qua', 'tet', 'am'] },
    { match: /me bim|tre em|be gai|be trai|cho be|sau sinh/, tokens: ['me', 'be', 'tre em', 'kids', 'bim', 'sua'] },
    { match: /mac dep|di lam|cong so|di choi|hack dang|phoi do/, tokens: ['thoi trang', 'quan', 'ao', 'vay', 'dam', 'jean', 'polo', 'so mi', 'set bo'] },
    { match: /an vat|do an|healthy|giam can|an kieng/, tokens: ['do an', 'an vat', 'banh', 'hat', 'tra', 'detox', 'suc khoe'] }
  ];

  function extractQueryConstraints(rawQ) {
    const qNorm = normVi(rawQ);
    let maxPrice = null;
    const pm = qNorm.match(/(?:<|duoi)\s*(\d+)\s*k/);
    if (pm) maxPrice = Number(pm[1]) * 1000;
    const cleanQ = qNorm.replace(/(?:<|duoi)\s*\d+\s*k/g, '').trim();
    const expandedTokens = [];
    NEED_SYNONYMS.forEach(rule => {
      if (rule.match.test(cleanQ)) expandedTokens.push(...rule.tokens);
    });
    return { cleanQ, maxPrice, expandedTokens };
  }

  /* --------------------------------------------------------------------------
     UNIFIED STOREFRONT CATALOG (SUPABASE PRODUCTS + TRENDS + LIVE TAP RESULTS)
     -------------------------------------------------------------------------- */
  function normalizeStoreItem(raw, origin) {
    const id = String(raw.id || raw.productId || raw.sku || ('st_' + Math.random().toString(36).slice(2, 8)));
    const price = Number(raw.price || 0) || 0;
    const baseComm = Number(raw.baseCommPct ?? raw.commissionPct ?? raw.tapCommPct ?? 0) || 0;
    const tapComm = Number(raw.tapCommPct ?? 0) || 0;
    const adsComm = Number(raw.tapAdsPct ?? raw.adsCommPct ?? raw.shopAdsPct ?? 0) || 0;
    const bestComm = Math.max(baseComm, tapComm);
    const soldCount = Number(raw.soldCount || raw.sold || 0) || 0;
    const rating = Number(raw.rating || 0) || 0;
    const tapLink = String(raw.tapLink || '').trim();
    const tiktokUrl = String(raw.productUrl || raw.tiktokUrl || '').trim();
    const hasTap = Boolean(tapLink);
    const hasFreeSample = Boolean(raw.hasFreeSample);
    const category = String(raw.category || '').trim();
    const shopName = String(raw.shopName || '').trim();
    const salesSignal = String(raw.salesSignal || (raw.extra && raw.extra.salesSignal) || '').trim();

    // Tinh diem tiem nang minh bach (0-100) dua tren dung tieu chi Affiliate co so lieu that
    let score = 35;
    const scoreReasons = [];
    if (bestComm > 10) { score += 20; scoreReasons.push(`+20đ: Hoa hồng ${bestComm}% (>10%)`); }
    else if (bestComm > 0) { score += 8; scoreReasons.push(`+8đ: Hoa hồng ${bestComm}%`); }
    if (adsComm > 3) { score += 15; scoreReasons.push(`+15đ: Hoa hồng Ads ${adsComm}% (>3%)`); }
    else if (adsComm > 0) { score += 6; scoreReasons.push(`+6đ: Hoa hồng Ads ${adsComm}%`); }
    if (hasTap) { score += 15; scoreReasons.push('+15đ: Có Link TAP Ưu tiên 1'); }
    if (hasFreeSample) { score += 8; scoreReasons.push('+8đ: Hỗ trợ Free Sample'); }
    if (price > 0 && price <= 350000) { score += 7; scoreReasons.push('+7đ: Giá dễ mua (≤350K)'); }
    if (soldCount >= 1000 || /bán chạy|tăng|top|hot|viral/i.test(salesSignal)) { score += 10; scoreReasons.push('+10đ: Tín hiệu bán/xu hướng tốt'); }
    if (rating >= 4.7) { score += 5; scoreReasons.push(`+5đ: Đánh giá tốt (${rating}★)`); }
    score = Math.min(100, score);

    // Dem so luong KOC da gan & doanh thu/video thuc te trong he thong
    const db = window.db || {};
    const samples = (db.samples || []).filter(s => s.productId === id || (raw.sku && s.productId === raw.sku) || (raw.name && normVi(s.productName) === normVi(raw.name)));
    const assignedKocCount = new Set(samples.map(s => s.kocId).filter(Boolean)).size;
    const totalVideosPosted = samples.reduce((a, s) => a + (Number(s.videosPosted) || (Array.isArray(s.videos) ? s.videos.length : 0)), 0);
    const totalOrders = samples.reduce((a, s) => a + (Number(s.orders) || 0), 0);
    const totalGmv = samples.reduce((a, s) => a + (Number(s.gmv) || 0), 0);

    // Phan loai 3 nhom tu dong theo tieu chi da chot (Q16)
    let statusBucket = raw.classification || '';
    if (!['test', 'scale', 'stop'].includes(statusBucket)) {
      if (totalOrders >= 5) statusBucket = 'scale';
      else if (totalVideosPosted >= 4 && totalOrders === 0) statusBucket = 'stop';
      else statusBucket = 'test';
    }

    // Tin hieu mua vu & xu huong
    const fullText = normVi(`${raw.name || ''} ${category} ${salesSignal} ${raw.note || ''}`);
    const isSeasonal = /tet|mua dong|ao khoac|ao gio|len|ni|phao|noel|le|he|chong nang|giu nhiet/.test(fullText);
    const isTrending = Boolean(salesSignal) || /trend|hot|viral|xuhuong|tang truong/.test(fullText) || origin === 'trend';
    const isBestseller = soldCount >= 500 || totalOrders >= 5 || /ban chay|top|best/.test(fullText);
    const isNew = Boolean(raw.createdAt && (Date.now() - new Date(raw.createdAt).getTime()) < 14 * 86400000);

    // Danh gia uy tin Shop (chi tinh tu du lieu that)
    let shopTrustScore = 0;
    const shopTrustNotes = [];
    if (rating >= 4.7) { shopTrustScore += 35; shopTrustNotes.push(`Đánh giá ${rating}★`); }
    if (hasTap && adsComm > 3) { shopTrustScore += 30; shopTrustNotes.push('Có chiến dịch TAP + Ads >3% ổn định'); }
    else if (hasTap) { shopTrustScore += 20; shopTrustNotes.push('Đã duyệt trên hệ thống TAP'); }
    if (hasFreeSample) { shopTrustScore += 20; shopTrustNotes.push('Hỗ trợ Mẫu Miễn Phí'); }
    if (soldCount >= 1000) { shopTrustScore += 15; shopTrustNotes.push(`Lượt bán tích lũy ${fmtCompact(soldCount)}`); }

    // Muc do canh tranh uoc luong minh bach
    const competition = assignedKocCount >= 5 ? 'high' : (soldCount >= 50000 ? 'high' : (soldCount >= 5000 ? 'medium' : 'low'));

    return {
      id,
      origin,
      sku: String(raw.sku || raw.productId || id),
      productId: String(raw.productId || ''),
      name: String(raw.name || 'Sản phẩm TikTok Shop'),
      category,
      price,
      imageUrl: String(raw.imageUrl || '').trim(),
      shopName,
      shopShippingNote: String(raw.shopShippingNote || '').trim(),
      shopTrustScore,
      shopTrustNotes,
      tapLink,
      tiktokUrl,
      hasTap,
      linkSource: hasTap ? 'tap' : (tiktokUrl ? 'tiktok' : ''),
      tapCampaign: String(raw.tapCampaign || '').trim(),
      yellowWarning: Boolean(raw.yellowWarning),
      warningNote: String(raw.warningNote || '').trim(),
      baseComm,
      tapComm,
      bestComm,
      adsComm,
      hasFreeSample,
      soldCount,
      rating,
      stock: Number(raw.stock || 0) || null,
      salesSignal,
      note: String(raw.note || '').trim(),
      sourceLabel: hasTap ? 'Ưu tiên 1 · Kho Link TAP' : (origin === 'tiktok_live' ? 'TikTok Shop Affiliate · Trực tiếp' : origin === 'supabase' ? 'Kho SP Supabase / Partner' : origin === 'tap_live' ? 'Kho 31.195 Link TAP (Live)' : 'Nguồn Partner / Xu hướng'),
      inVault: origin === 'supabase' || raw.inVault === true,
      score,
      scoreReasons,
      statusBucket, // test | scale | stop
      isSeasonal,
      isTrending,
      isBestseller,
      isNew,
      competition,
      assignedKocCount,
      totalVideosPosted,
      totalOrders,
      totalGmv,
      raw
    };
  }

  function getUnifiedStoreCatalog() {
    const db = window.db || {};
    const items = [];
    const seen = new Set();

    const stored = new Map((db.products || []).filter(product => product && product.active !== false)
      .map(product => [String(product.productId || product.sku || ''), product]));
    state.tiktokItems.forEach(product => {
      const key = normVi(product.productId);
      if (seen.has(key)) return;
      seen.add(key);
      const saved = stored.get(product.productId);
      items.push(normalizeStoreItem(saved ? {
        ...saved,
        ...product,
        id: saved.id,
        sku: saved.sku,
        inVault: true
      } : product, 'tiktok_live'));
    });

    // 1. Saved products from Supabase / local db.products
    (db.products || []).forEach(p => {
      if (!p || p.active === false) return;
      const key = normVi(p.productId || p.sku || p.name);
      if (key && seen.has(key)) return;
      if (key) seen.add(key);
      items.push(normalizeStoreItem(p, 'supabase'));
    });

    // 2. Live TAP search results (when user queried Kho 31.195 TAP)
    (state.tapLiveItems || []).forEach(t => {
      const key = normVi(t.productId || t.sku || t.name);
      if (key && seen.has(key)) return;
      if (key) seen.add(key);
      items.push(normalizeStoreItem(t, 'tap_live'));
    });

    // 3. Curated customTrends / trends-data.json items not yet in db.products
    const trendsArr = (db.customTrends || []).concat(Array.isArray(window._loadedTrendsFeed) ? window._loadedTrendsFeed : []);
    trendsArr.forEach(tr => {
      if (!tr || !tr.name) return;
      const key = normVi(tr.sku || tr.name);
      if (key && seen.has(key)) return;
      if (key) seen.add(key);
      items.push(normalizeStoreItem(tr, 'trend'));
    });

    return items;
  }

  /* --------------------------------------------------------------------------
     SMART 4-FACTOR KOC MATCHING (40% NGÀNH/TỆP · 30% GMV/LIVE · 20% ĐÚNG HẠN · 10% TRỐNG LỊCH)
     -------------------------------------------------------------------------- */
  function scoreKocForProduct(koc, prod) {
    const pText = normVi(`${prod.name} ${prod.category} ${prod.tapCampaign} ${prod.note}`);
    const kText = normVi(`${koc.niche || ''} ${(koc.persona && koc.persona.targetAudience) || ''} ${(koc.persona && koc.persona.interests) || ''}`);

    // 40% Trung nganh hang & tep khach
    let nicheScore = 10;
    const pTokens = pText.split(/[\s,()\-/&]+/).filter(w => w.length >= 3);
    const matched = pTokens.filter(t => kText.includes(t));
    if (matched.length >= 2) nicheScore = 40;
    else if (matched.length === 1) nicheScore = 28;
    else if (kText && pText && ((kText.includes('thoi trang') && /ao|quan|vay|dam|set|jean|polo|thoi trang/.test(pText))
      || (kText.includes('gia dung') && /giay|may|bep|nha|binh|khan|gia dung/.test(pText))
      || (kText.includes('lam dep') && /kem|serum|da|toc|son|mat na|my pham/.test(pText))
      || (kText.includes('tre em') && /be|tre em|kids/.test(pText)))) {
      nicheScore = 36;
    }

    // 30% GMV & Doanh thu Live PART
    const pc = koc.partCompass || {};
    const gmv = Number(pc.gmv || (koc.growth && (koc.growth.gmv || koc.growth.prevGmv)) || 0) || 0;
    let gmvScore = 5;
    if (gmv >= 500000000) gmvScore = 30;
    else if (gmv >= 100000000) gmvScore = 24;
    else if (gmv >= 20000000) gmvScore = 18;
    else if (gmv > 0) gmvScore = 12;

    // 20% Ty le tra video dung han (tu du lieu mau thuc te)
    const samples = (window.db && window.db.samples || []).filter(s => s.kocId === koc.id);
    const vidsReq = samples.reduce((a, s) => a + (Number(s.videosRequired) || 0), 0);
    const vidsPost = samples.reduce((a, s) => a + (Number(s.videosPosted) || (Array.isArray(s.videos) ? s.videos.length : 0)), 0);
    const onTimeScore = vidsReq > 0 ? Math.round(Math.min(1, vidsPost / vidsReq) * 20) : 12;

    // 10% Trong lich mau (<= 3 mau/tuan)
    const weekAgo = Date.now() - 7 * 86400000;
    const recentSamples = samples.filter(s => s.assignmentType !== 'link_only' && s.createdAt && new Date(s.createdAt).getTime() >= weekAgo).length;
    const capScore = recentSamples === 0 ? 10 : recentSamples <= 2 ? 7 : 2;

    const total = nicheScore + gmvScore + onTimeScore + capScore;
    return {
      koc,
      total,
      nicheScore,
      gmvScore,
      onTimeScore,
      capScore,
      gmv,
      recentSamples,
      reason: `Ngành ${nicheScore}/40 · GMV ${gmvScore}/30 · Video ${onTimeScore}/20 · Trống lịch ${capScore}/10`
    };
  }

  function getRecommendedKocsForProduct(prod, limit) {
    const kocs = ((window.db && window.db.kocs) || []).filter(k => k.kocGroup === 'care');
    return kocs.map(k => scoreKocForProduct(k, prod))
      .sort((a, b) => b.total - a.total)
      .slice(0, limit || 6);
  }

  /* --------------------------------------------------------------------------
     FILTER & SORT ENGINE (MỤC 2 & MỤC 4)
     -------------------------------------------------------------------------- */
  function filterAndSortCatalog(allItems) {
    const { cleanQ, maxPrice, expandedTokens } = extractQueryConstraints(state.query);
    const targetKoc = state.targetKocId ? ((window.db && window.db.kocs) || []).find(k => k.id === state.targetKocId) : null;

    let list = allItems.filter(it => {
      // Tab filter
      if (state.tab === 'bestseller' && !it.isBestseller) return false;
      if (state.tab === 'trending' && !it.isTrending) return false;
      if (state.tab === 'new' && !it.isNew) return false;
      if (state.tab === 'seasonal' && !it.isSeasonal) return false;
      if (state.tab === 'favorite' && !state.favIds.has(it.id)) return false;
      if (state.tab === 'potential' && !state.potentialIds.has(it.id)) return false;
      if (state.tab === 'running' && it.statusBucket !== 'scale') return false;
      if (state.tab === 'stop' && it.statusBucket !== 'stop') return false;

      // Search & AI customer need matching
      if (cleanQ || maxPrice) {
        if (maxPrice && it.price > 0 && it.price > maxPrice) return false;
        if (cleanQ && it.origin !== 'tiktok_live') {
          const hay = normVi(`${it.name} ${it.sku} ${it.productId} ${it.category} ${it.shopName} ${it.tapCampaign} ${it.salesSignal} ${it.note}`);
          const directHit = hay.includes(cleanQ) || cleanQ.split(/\s+/).filter(Boolean).every(w => hay.includes(w));
          const needHit = expandedTokens.length > 0 && expandedTokens.some(tok => hay.includes(tok));
          if (!directHit && !needHit) return false;
        }
      }

      if (state.category && !normVi(it.category).includes(normVi(state.category))) return false;
      if (state.fComm10 && !(it.bestComm > 10)) return false;
      if (state.fAds3 && !(it.adsComm > 3)) return false;
      if (state.fHasTap && !it.hasTap) return false;
      if (state.fFreeSample && !it.hasFreeSample) return false;

      if (state.priceRange) {
        if (state.priceRange === 'lt100' && !(it.price > 0 && it.price < 100000)) return false;
        if (state.priceRange === '100_300' && !(it.price >= 100000 && it.price <= 300000)) return false;
        if (state.priceRange === '300_500' && !(it.price > 300000 && it.price <= 500000)) return false;
        if (state.priceRange === 'gt500' && !(it.price > 500000)) return false;
      }

      if (state.shopTrust === 'high' && !(it.rating >= 4.7 || it.shopTrustScore >= 50)) return false;
      if (state.shopTrust === 'tap_stable' && !(it.hasTap && it.adsComm > 3)) return false;
      if (state.competition && it.competition !== state.competition) return false;
      return true;
    });

    if (targetKoc) {
      list = list.map(it => Object.assign({}, it, { _kocFit: scoreKocForProduct(targetKoc, it).total }));
      list.sort((a, b) => (b._kocFit - a._kocFit) || (b.score - a.score));
      return list;
    }

    if (state.sortBy === 'comm') list.sort((a, b) => (b.bestComm - a.bestComm) || (b.adsComm - a.adsComm));
    else if (state.sortBy === 'sold') list.sort((a, b) => (b.soldCount - a.soldCount) || (b.totalOrders - a.totalOrders));
    else if (state.sortBy === 'price_asc') list.sort((a, b) => (a.price || 9e9) - (b.price || 9e9));
    else if (state.sortBy === 'price_desc') list.sort((a, b) => (b.price || 0) - (a.price || 0));
    else list.sort((a, b) => (b.score - a.score) || (b.hasTap ? 1 : 0) - (a.hasTap ? 1 : 0) || (b.bestComm - a.bestComm));

    return list;
  }

  /* --------------------------------------------------------------------------
     HOOK & AI PRODUCT ANALYSIS (MỤC 6)
     -------------------------------------------------------------------------- */
  function buildProductHooks(it) {
    const name = it.name;
    const priceTxt = it.price ? `chỉ ${fmtMoney(it.price)}` : 'giá cực hời';
    return [
      `Hook Nỗi đau: "Ai đang tốn tiền vì mua nhầm ${it.category || 'đồ này'} thì dừng lại 3 giây xem em test thật ${name}!"`,
      `Hook So sánh / Giá: "Không tin nổi ${priceTxt} mà chất lượng ${name} lại ổn áp thế này — xem cận chất trước khi chốt nha!"`,
      `Hook Trải nghiệm thực tế: "Dùng ${name} suốt 7 ngày và đây là 2 điểm ưng nhất + 1 điểm cần lưu ý trước khi mua..."`
    ];
  }

  async function runGeminiProductIdeas(it) {
    const apiKey = localStorage.getItem('phs_gemini_api_key_local') || '';
    if (!apiKey) {
      if (typeof window.showToast === 'function') window.showToast('Chưa có Gemini API Key. Nhập miễn phí tại mục AI Nội dung Video!', 'warning');
      return;
    }
    state.aiHookLoading = true;
    state.aiHookFor = it.id;
    state.aiHookText = '';
    if (typeof window.renderApp === 'function') window.renderApp();
    const prompt = `Bạn là chuyên gia TikTok Shop Affiliate Việt Nam. Dựa trên sản phẩm thực tế sau (KHÔNG bịa thêm số liệu):
- Tên SP: ${it.name}
- Ngành hàng: ${it.category || 'Chưa có dữ liệu'}
- Giá bán: ${it.price ? fmtMoney(it.price) : 'Chưa có dữ liệu'}
- Shop: ${it.shopName || 'Chưa có dữ liệu'}
- Hoa hồng cơ bản: ${it.bestComm ? it.bestComm + '%' : 'Chưa có dữ liệu'} · Ads: ${it.adsComm ? it.adsComm + '%' : 'Chưa có dữ liệu'}
- Có Link TAP: ${it.hasTap ? 'Có (Ưu tiên 1)' : 'Chưa có'}

Hãy viết ngắn gọn, thực chiến:
1. Đánh giá xu hướng, nhu cầu thị trường & cạnh tranh (2-3 dòng).
2. 3 câu Hook mở đầu 3 giây đầu cực cuốn cho video TikTok bán SP này.
3. Gợi ý 2 góc quay chốt đơn + CTA chuẩn TikTok Shop.`;
    try {
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      });
      const j = await resp.json();
      state.aiHookText = j?.candidates?.[0]?.content?.parts?.[0]?.text || 'Không nhận được phản hồi từ Gemini.';
    } catch (e) {
      state.aiHookText = 'Lỗi Gemini AI: ' + e.message;
    } finally {
      state.aiHookLoading = false;
      if (typeof window.renderApp === 'function') window.renderApp();
    }
  }

  /* --------------------------------------------------------------------------
     ACTIONS: SAVE TO VAULT, STATUS, TAP CHECK, MULTI-KOC ASSIGN (MỤC 5 & 7)
     -------------------------------------------------------------------------- */
  function findItemById(id) {
    return getUnifiedStoreCatalog().find(x => x.id === id) || null;
  }

  function saveItemToVault(it, overrideStatus) {
    if (!window.db || !it) return null;
    const now = new Date().toISOString();
    let existing = (window.db.products || []).find(p => p.id === it.id || (it.sku && p.sku === it.sku));
    const cls = overrideStatus || it.statusBucket || 'test';
    if (existing) {
      Object.assign(existing, {
        tapLink: it.tapLink || existing.tapLink || '',
        linkSource: (it.tapLink || existing.tapLink) ? 'tap' : 'tiktok',
        baseCommPct: it.bestComm || existing.baseCommPct || 0,
        tapCommPct: it.tapComm || existing.tapCommPct || 0,
        tapAdsPct: it.adsComm || existing.tapAdsPct || 0,
        classification: cls,
        score100: it.score,
        shopName: it.shopName || existing.shopName || '',
        updatedAt: now
      });
    } else {
      existing = {
        id: it.id,
        productId: it.productId || it.sku,
        sku: it.sku,
        name: it.name,
        category: it.category,
        price: it.price,
        stock: it.stock || 0,
        unit: 'cái',
        soldCount: it.soldCount,
        rating: it.rating,
        imageUrl: it.imageUrl,
        productUrl: it.tiktokUrl,
        tapLink: it.tapLink,
        linkSource: it.hasTap ? 'tap' : 'tiktok',
        sourceTier: it.hasTap ? 'tap' : 'part_csv',
        baseCommPct: it.bestComm,
        tapCommPct: it.tapComm,
        tapAdsPct: it.adsComm,
        hasFreeSample: it.hasFreeSample,
        tapCampaign: it.tapCampaign,
        yellowWarning: it.yellowWarning,
        warningNote: it.warningNote,
        classification: cls,
        score100: it.score,
        shopName: it.shopName,
        shopCredibilityScore: it.shopTrustScore,
        shopShippingNote: it.shopShippingNote,
        active: true,
        note: it.note,
        createdAt: now,
        updatedAt: now
      };
      window.db.products.unshift(existing);
    }
    if (typeof window.saveDB === 'function') window.saveDB();
    return existing;
  }

  function openAssignKocsModal(itemId, preselectKocId) {
    const it = findItemById(itemId);
    if (!it || typeof window.openModal !== 'function') return;
    const careKocs = ((window.db && window.db.kocs) || []).filter(k => k.kocGroup === 'care');
    const ranked = careKocs.map(k => scoreKocForProduct(k, it)).sort((a, b) => b.total - a.total);
    const staffList = (window.db && Array.isArray(window.db.staff)) ? window.db.staff : [];
    const sess = (() => { try { return JSON.parse(localStorage.getItem('phs_koc_session_v1') || 'null'); } catch (_) { return null; } })();
    const defaultStaff = (sess && (sess.staffId || sess.id)) || '';
    const linkPriorityBanner = it.hasTap
      ? `<div style="padding:9px 11px;border-radius:8px;background:#ecfdf5;border:1px solid #6ee7b7;font-size:12px;color:#065f46;margin-bottom:10px">✅ <b>Ưu tiên 1 — Dùng Link TAP tối ưu hoa hồng</b>${it.tapComm ? ` (${it.tapComm}%)` : ''}${it.yellowWarning ? ' · ⚠️ Có lưu ý vàng trên file TAP' : ''}</div>`
      : `<div style="padding:9px 11px;border-radius:8px;background:#fffbeb;border:1px solid #fcd34d;font-size:12px;color:#92400e;margin-bottom:10px">ℹ️ Chưa thấy Link TAP — tạm dùng <b>Ưu tiên 2 (Link TikTok Shop)</b>. Nên kiểm tra lại Kho TAP trước khi gửi đại trà.</div>`;

    const body = `
      <div style="display:flex;gap:10px;align-items:center;padding:10px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:10px">
        ${it.imageUrl ? `<img src="${esc(it.imageUrl)}" style="width:48px;height:48px;border-radius:8px;object-fit:cover">` : ''}
        <div style="min-width:0">
          <div style="font-weight:800;font-size:13.5px">${esc(it.name)}</div>
          <div style="font-size:12px;color:var(--text-3)">${it.price ? fmtMoney(it.price) : 'Chưa có giá'} · HH ${it.bestComm ? it.bestComm + '%' : '—'} · Ads ${it.adsComm ? it.adsComm + '%' : '—'}</div>
        </div>
      </div>
      ${linkPriorityBanner}
      <form id="storeAssignKocsForm" class="form-grid" onsubmit="window.PHS_STORE.submitAssignKocs(event, '${esc(it.id)}')">
        <div class="form-group">
          <label class="form-label">Hình thức triển khai (Tách rõ Link vs Mẫu) <span class="req">*</span></label>
          <select class="form-control" name="assignmentType">
            <option value="link_only">🔗 Gắn Link bán (không gửi mẫu vật lý)</option>
            <option value="physical_sample">📦 Giao mẫu vật lý (có mã vận đơn · ngưỡng ≤3 mẫu/tuần/KOC)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Nhân sự phụ trách theo dõi</label>
          <select class="form-control" name="staffId">
            <option value="">— Chưa phân công —</option>
            ${staffList.map(st => `<option value="${esc(st.id)}" ${st.id === defaultStaff ? 'selected' : ''}>${esc(st.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Số video cam kết / KOC</label>
          <input type="number" min="1" max="20" class="form-control" name="videosRequired" value="1">
        </div>
        <div class="form-group">
          <label class="form-label">Mã vận đơn (nếu giao mẫu vật lý)</label>
          <input class="form-control" name="trackingCode" placeholder="VD: 159498332527 (để trống nếu gắn link)">
        </div>
        <div class="form-group full">
          <label class="form-label">Chọn 1 hoặc nhiều KOC đang chăm sóc (Đã xếp hạng độ khớp 4 trọng số 40/30/20/10) <span class="req">*</span></label>
          <input type="search" class="form-control" aria-label="Tìm KOC" placeholder="Tên, TikTok ID hoặc username" oninput="filterProductKocChoices(this.value)">
          <div style="max-height:240px;overflow-y:auto;border:1px solid var(--border);border-radius:10px;padding:6px">
            ${ranked.map(r => `
              <label data-koc-search="${esc([r.koc.name,r.koc.handle,r.koc.tiktokId,r.koc.tiktokUserId].filter(Boolean).join(' '))}" style="display:flex;align-items:center;gap:9px;padding:7px 8px;border-bottom:1px solid var(--border);cursor:pointer;font-size:12.5px">
                <input type="checkbox" class="store-assign-koc-chk" value="${esc(r.koc.id)}" ${preselectKocId === r.koc.id ? 'checked' : ''} style="width:16px;height:16px;accent-color:#dc2626">
                <div style="flex:1;min-width:0">
                  <div style="font-weight:700">${esc(r.koc.name)} <span style="font-weight:500;color:var(--text-3)">${esc(r.koc.handle)}</span></div>
                  <div style="font-size:11px;color:var(--text-3)">${esc(r.koc.niche || 'Chưa có ngành')} · ${r.reason}</div>
                </div>
                <span class="badge ${r.total >= 70 ? 'badge-success' : r.total >= 50 ? 'badge-primary' : 'badge-neutral'} num">Khớp ${r.total}%</span>
                ${r.recentSamples >= 3 ? `<span class="badge badge-warning" title="KOC đã nhận ≥3 mẫu tuần này — Quản lý cần duyệt">⚠️ ${r.recentSamples} mẫu/tuần</span>` : ''}
              </label>`).join('')}
          </div>
        </div>
      </form>`;
    const foot = `
      <button type="button" class="btn" onclick="closeModal()">Hủy</button>
      <button type="submit" form="storeAssignKocsForm" class="btn btn-primary">🚀 Gắn SP cho KOC đã chọn</button>`;
    window.openModal(`👥 Phân phối sản phẩm cho KOC`, body, foot, true);
  }

  function submitAssignKocs(e, itemId) {
    e.preventDefault();
    const it = findItemById(itemId);
    if (!it || !window.db) return;
    const kocIds = Array.from(document.querySelectorAll('.store-assign-koc-chk:checked')).map(el => el.value);
    if (!kocIds.length) {
      if (typeof window.showToast === 'function') window.showToast('Hãy tích chọn ít nhất 1 KOC!', 'warning');
      return;
    }
    const f = e.target;
    const assignType = f.assignmentType.value === 'physical_sample' ? 'physical_sample' : 'link_only';
    const defaultStaffId = f.staffId.value || '';
    const videosReq = Math.max(1, Number(f.videosRequired.value || 1));
    const trackingCode = f.trackingCode.value.trim();
    if (assignType === 'physical_sample' && trackingCode && kocIds.length > 1) {
      window.showToast('Chọn một KOC khi nhập mã vận đơn hoặc thêm mã riêng sau khi tạo các đơn.', 'warning');
      return;
    }
    const product = saveItemToVault(it, it.statusBucket === 'stop' ? 'test' : it.statusBucket);
    if (!product) return;
    const now = new Date().toISOString();
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(now));
    const sess = (() => { try { return JSON.parse(localStorage.getItem('phs_koc_session_v1') || 'null'); } catch (_) { return null; } })();

    let overQuotaCnt = 0;
    kocIds.forEach(kid => {
      const koc = window.db.kocs.find(row => row.id === kid);
      const staffId = defaultStaffId || koc?.staffId || '';
      const weekAgo = Date.now() - 7 * 86400000;
      const recentPhys = (window.db.samples || []).filter(s => s.kocId === kid && s.assignmentType !== 'link_only' && s.createdAt && new Date(s.createdAt).getTime() >= weekAgo).length;
      const needsApproval = assignType === 'physical_sample' && recentPhys >= 3;
      if (needsApproval) overQuotaCnt++;
      window.db.samples.unshift({
        id: 'smp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        kocId: kid,
        productId: product.id,
        productName: it.name,
        imageUrl: it.imageUrl,
        assignmentType: assignType,
        tapLink: it.tapLink,
        productUrl: it.tapLink || it.tiktokUrl,
        linkSource: it.hasTap ? 'tap' : 'tiktok',
        trackingCode: assignType === 'physical_sample' ? trackingCode : '',
        shippingStatus: assignType === 'link_only' ? 'received' : (trackingCode ? 'shipping' : 'pending'),
        status: assignType === 'link_only' ? 'received' : (trackingCode ? 'shipping' : 'pending'),
        videosRequired: videosReq,
        videosPosted: 0,
        videos: [],
        qty: assignType === 'link_only' ? 0 : 1,
        sentDate: assignType === 'physical_sample' && trackingCode ? today : '',
        orders: 0,
        gmv: 0,
        commission: 0,
        approvalStatus: needsApproval ? 'pending_manager' : 'auto_approved',
        staffId: staffId,
        ownerId: (sess && sess.provider === 'supabase') ? (staffId || sess.id) : '',
        teamId: (sess && sess.teamId) || '',
        note: `${assignType === 'link_only' ? 'Gắn Link bán' : 'Giao mẫu vật lý'} từ Cửa hàng · ${it.hasTap ? 'Link TAP (UT1)' : 'Link TikTok Shop (UT2)'}`,
        createdAt: now,
        updatedAt: now
      });
    });

    if (typeof window.saveDB === 'function') window.saveDB();
    if (typeof window.closeModal === 'function') window.closeModal();
    if (typeof window.renderApp === 'function') window.renderApp();
    if (typeof window.showToast === 'function') {
      window.showToast(
        `✅ Đã gắn "${it.name}" cho ${kocIds.length} KOC (${assignType === 'link_only' ? 'Gắn Link bán' : 'Giao mẫu vật lý'})${overQuotaCnt ? ` · ⚠️ ${overQuotaCnt} phiếu vượt 3 mẫu/tuần cần Quản lý duyệt` : ''}!`,
        overQuotaCnt ? 'warning' : 'success'
      );
    }
  }

  /* --------------------------------------------------------------------------
     INLINE DETAIL POPUP / DRAWER (KHÔNG MẤT VỊ TRÍ CUỘN — MỤC 3, 5, 6, 7)
     -------------------------------------------------------------------------- */
  function openProductDetailModal(itemId) {
    const it = findItemById(itemId);
    if (!it || typeof window.openModal !== 'function') return;
    state.detailItemId = it.id;
    const recs = getRecommendedKocsForProduct(it, 5);
    const hooks = buildProductHooks(it);
    const isFav = state.favIds.has(it.id);
    const isPot = state.potentialIds.has(it.id);

    const statusBadge = it.statusBucket === 'scale'
      ? '<span class="badge badge-success">🚀 Đang chạy / Nên đẩy mạnh</span>'
      : it.statusBucket === 'stop'
        ? '<span class="badge badge-danger">⛔ Cần dừng khai thác</span>'
        : '<span class="badge badge-primary">🧪 Nên thử nghiệm / Tiềm năng</span>';

    const kv = (l, v) => `<div style="padding:8px 10px;border-radius:8px;background:var(--surface-2);border:1px solid var(--border)"><div style="font-size:11px;color:var(--text-3)">${l}</div><div style="font-size:13px;font-weight:700;margin-top:2px">${v}</div></div>`;

    const body = `
      <!-- Header Sản phẩm -->
      <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:14px">
        <div style="width:120px;height:120px;border-radius:12px;overflow:hidden;border:1px solid var(--border);background:#f3f4f6;flex-shrink:0;display:flex;align-items:center;justify-content:center">
          ${it.imageUrl ? `<img src="${esc(it.imageUrl)}" alt="${esc(it.name)}" style="width:100%;height:100%;object-fit:cover" onerror="this.remove()">` : '<span style="font-size:32px">🛍️</span>'}
        </div>
        <div style="flex:1;min-width:220px">
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
            ${it.hasTap ? `<span class="badge badge-success">✓ Ưu tiên 1 · Link TAP${it.tapComm ? ' ' + it.tapComm + '%' : ''}</span>` : '<span class="badge badge-neutral">Ưu tiên 2 · Link TikTok Shop</span>'}
            ${it.yellowWarning ? `<span class="badge badge-warning">⚠️ Cảnh báo vàng TAP${it.warningNote ? ': ' + esc(it.warningNote) : ''}</span>` : ''}
            ${statusBadge}
            <span class="badge badge-warning num">⭐ Điểm AI: ${it.score}/100</span>
          </div>
          <h3 style="margin:0 0 6px;font-size:16.5px;line-height:1.35">${esc(it.name)}</h3>
          <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:8px" class="num">
            <span style="font-size:20px;font-weight:900;color:#dc2626">${it.price ? fmtMoney(it.price) : 'Chưa có giá'}</span>
            <span style="font-size:12.5px;color:var(--text-2)">Shop: <b>${it.shopName ? esc(it.shopName) : 'Chưa có dữ liệu'}</b></span>
            <span style="font-size:12px;color:var(--text-3)">Mã SP: <code>${esc(it.sku)}</code></span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn btn-xs ${isFav ? 'btn-danger' : ''}" onclick="window.PHS_STORE.toggleFav('${esc(it.id)}', true)">${isFav ? '❤️ Đã thích' : '🤍 Yêu thích (Cá nhân)'}</button>
            <button type="button" class="btn btn-xs ${isPot ? 'btn-warning' : ''}" onclick="window.PHS_STORE.togglePotential('${esc(it.id)}', true)">${isPot ? '⭐ SP Tiềm năng (Team)' : '☆ Đưa vào SP Tiềm năng Team'}</button>
            <button type="button" class="btn btn-xs btn-success" onclick="window.PHS_STORE.saveToVault('${esc(it.id)}')">💾 ${it.inVault ? 'Cập nhật kho chung' : 'Lưu vào kho SP chung'}</button>
          </div>
        </div>
      </div>

      <!-- MỤC 3: THÔNG TIN CHI TIẾT MINH BẠCH -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;margin-bottom:14px" class="num">
        ${kv('Hoa hồng cơ bản', it.bestComm ? `<span style="color:#059669">${it.bestComm}%</span>` : noData())}
        ${kv('Hoa hồng Quảng cáo (Ads)', it.adsComm ? `<span style="color:#2563eb">${it.adsComm}%</span>` : noData())}
        ${kv('Lượt bán tích lũy', it.soldCount ? fmtCompact(it.soldCount) : noData('Cần TikTok Shop API / Partner CSV'))}
        ${kv('Đánh giá Shop / SP', it.rating ? `${it.rating} ★` : noData())}
        ${kv('Điều kiện mẫu (Free Sample)', it.hasFreeSample ? '<span style="color:#059669">✓ Hỗ trợ Free Sample</span>' : noData('Chưa xác nhận từ Shop'))}
        ${kv('Tồn kho / Nguồn hàng', it.stock ? `${it.stock.toLocaleString('vi-VN')} cái` : noData('Cần Product API'))}
        ${kv('KOC đang triển khai', `${it.assignedKocCount} KOC · ${it.totalVideosPosted} video`)}
        ${kv('Doanh thu GMV nội bộ', it.totalGmv ? fmtMoney(it.totalGmv) : '0đ')}
      </div>

      <!-- MỤC 5: TÍCH HỢP TAP — ƯU TIÊN LINK BẮT BUỘC -->
      <div style="padding:11px 13px;border-radius:10px;background:${it.hasTap ? '#ecfdf5' : '#f8fafc'};border:1px solid ${it.hasTap ? '#6ee7b7' : '#cbd5e1'};margin-bottom:14px;font-size:12.5px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <b>🔗 Tích hợp Link TAP (Ưu tiên 1 → Tối ưu hoa hồng):</b>
            ${it.hasTap
              ? `<div style="margin-top:3px"><a href="${esc(it.tapLink)}" target="_blank" rel="noopener noreferrer" style="font-weight:700;color:#047857">${esc(it.tapLink)} ↗</a>${it.tapCampaign ? ` · Chiến dịch: <b>${esc(it.tapCampaign)}</b>` : ''}</div>`
              : `<div style="margin-top:3px;color:#64748b">Chưa gắn Link TAP. ${it.tiktokUrl ? `Đang có link TikTok Shop (UT2): <a href="${esc(it.tiktokUrl)}" target="_blank" rel="noopener noreferrer">Mở TikTok Shop ↗</a>` : 'Chưa có link TikTok Shop.'}</div>`}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${it.hasTap ? `<button type="button" class="btn btn-xs btn-success" onclick="copyTextQuick('${esc(it.tapLink)}','Đã copy Link TAP Ưu tiên 1!')">📋 Copy Link TAP</button>` : ''}
            <button type="button" class="btn btn-xs btn-primary" onclick="window.PHS_STORE.checkTapForItem('${esc(it.id)}')">⚡ Kiểm tra trên Kho TAP</button>
          </div>
        </div>
      </div>

      <!-- ĐÁNH DẤU TRẠNG THÁI 3 NHÓM (MỤC 7) -->
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:14px;padding:9px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">
        <span style="font-size:12px;font-weight:700;margin-right:4px">Đánh dấu trạng thái SP:</span>
        <button type="button" class="btn btn-xs ${it.statusBucket === 'test' ? 'btn-primary' : ''}" onclick="window.PHS_STORE.setStatusBucket('${esc(it.id)}','test')">🧪 Tiềm năng / Thử nghiệm</button>
        <button type="button" class="btn btn-xs ${it.statusBucket === 'scale' ? 'btn-success' : ''}" onclick="window.PHS_STORE.setStatusBucket('${esc(it.id)}','scale')">🚀 Đang chạy / Đẩy mạnh</button>
        <button type="button" class="btn btn-xs ${it.statusBucket === 'stop' ? 'btn-danger' : ''}" onclick="window.PHS_STORE.setStatusBucket('${esc(it.id)}','stop')">⛔ Cần dừng</button>
      </div>

      <!-- MỤC 6: AI PHÂN TÍCH, GỢI Ý TOP KOC 4 TRỌNG SỐ & HOOK VIDEO -->
      <div style="padding:12px;border-radius:10px;background:#f8fafc;border:1px solid #cbd5e1">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <div style="font-weight:800;font-size:13.5px">🤖 AI Phân tích tiềm năng, Đề xuất KOC (40/30/20/10) &amp; Hook Video</div>
          <button type="button" class="btn btn-xs btn-primary" ${state.aiHookLoading ? 'disabled' : ''} onclick="window.PHS_STORE.runGeminiHooks('${esc(it.id)}')">
            ${state.aiHookLoading ? '⏳ Gemini đang viết...' : '✨ Phân tích & Kịch bản Gemini AI'}
          </button>
        </div>
        <div style="font-size:12px;color:#334155;margin-bottom:8px;line-height:1.5">
          <b>Điểm tiềm năng ${it.score}/100:</b> ${it.scoreReasons.length ? esc(it.scoreReasons.join(' · ')) : 'Cần bổ sung hoa hồng / TAP / lượt bán để chấm chính xác.'}<br>
          <b>Độ uy tín Shop (${it.shopTrustScore}/100):</b> ${it.shopTrustNotes.length ? esc(it.shopTrustNotes.join(' · ')) : 'Chưa có đủ chỉ số Shop.'}
          · <b>Cạnh tranh:</b> ${it.competition === 'low' ? '🟢 Thấp (dễ đánh)' : it.competition === 'medium' ? '🟡 Trung bình' : '🔴 Cao'}
        </div>

        <div style="font-weight:700;font-size:12.5px;margin-bottom:5px">🎯 Top KOC Đang chăm sóc phù hợp nhất (40% Ngành · 30% GMV · 20% Video · 10% Trống lịch):</div>
        <div style="display:flex;flex-direction:column;gap:5px;margin-bottom:10px">
          ${recs.map(r => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 9px;border-radius:8px;background:#fff;border:1px solid #e2e8f0;font-size:12px">
              <div style="min-width:0">
                <b>${esc(r.koc.name)}</b> <span style="color:#64748b">${esc(r.koc.handle)}</span> · <span style="color:#0f172a">${esc(r.koc.niche || 'Chưa có ngành')}</span>
                <div style="font-size:11px;color:#64748b">${r.reason}</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                <span class="badge ${r.total >= 70 ? 'badge-success' : 'badge-primary'} num">${r.total}%</span>
                <button type="button" class="btn btn-xs btn-primary" onclick="window.PHS_STORE.openAssignKocsModal('${esc(it.id)}','${esc(r.koc.id)}')">+ Gắn KOC</button>
              </div>
            </div>`).join('')}
        </div>

        <div style="font-weight:700;font-size:12.5px;margin-bottom:4px">🎬 Gợi ý 3 Hook mở đầu (3 giây đầu):</div>
        <div style="font-size:12px;color:#334155;line-height:1.55">
          ${hooks.map(h => `<div>• ${esc(h)}</div>`).join('')}
        </div>

        ${state.aiHookFor === it.id && state.aiHookText ? `
          <div style="margin-top:8px;padding:10px;border-radius:8px;background:#fff;border:1.5px solid #2563eb;white-space:pre-wrap;font-size:12px;line-height:1.55">${esc(state.aiHookText)}</div>` : ''}
      </div>`;

    const foot = `
      <button type="button" class="btn" onclick="closeModal()">Đóng</button>
      <button type="button" class="btn btn-primary" onclick="window.PHS_STORE.openAssignKocsModal('${esc(it.id)}')">👥 Gắn sản phẩm cho 1 hoặc nhiều KOC</button>`;
    window.openModal('🛍️ Chi tiết Sản phẩm TikTok Shop & TAP', body, foot, true);
  }

  /* --------------------------------------------------------------------------
     MAIN STOREFRONT VIEW (MỤC 1, 2, 4 — KIỂU CỬA HÀNG TIKTOK SHOP)
     -------------------------------------------------------------------------- */
  function renderStorefrontView() {
    const allItems = getUnifiedStoreCatalog();
    const filtered = filterAndSortCatalog(allItems);
    const categories = Array.from(new Set(allItems.map(x => x.category).filter(Boolean))).sort();
    const careKocs = ((window.db && window.db.kocs) || []).filter(k => k.kocGroup === 'care');

    const tabBtn = (id, label, cnt) => `
      <button type="button" class="btn btn-xs ${state.tab === id ? 'btn-primary' : ''}"
        style="${state.tab === id ? 'background:#dc2626;border-color:#dc2626;color:#fff' : ''}"
        onclick="window.PHS_STORE.setTab('${id}')">
        ${label}${cnt !== undefined ? ` (${cnt})` : ''}
      </button>`;

    const chipToggle = (active, label, fn) => `
      <button type="button" class="btn btn-xs"
        style="border-radius:999px;${active ? 'background:#111827;color:#fff;border-color:#111827;font-weight:700' : 'background:var(--surface);color:var(--text-2)'}"
        onclick="${fn}">
        ${active ? '✓ ' : ''}${label}
      </button>`;

    return `
      <!-- BANNER & THANH TÌM KIẾM KIỂU CỬA HÀNG TIKTOK SHOP -->
      <div class="card storefront-banner" style="margin-bottom:14px;background:linear-gradient(135deg,#111827 0%,#7f1d1d 100%);color:#fff;border:none">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
          <div>
            <div class="storefront-title">🛍️ CỬA HÀNG · Tìm kiếm &amp; Phân phối Sản phẩm TikTok Shop + TAP</div>
            <div style="font-size:12.5px;color:#fecaca">Ưu tiên 1: <b>Link TAP (tối ưu hoa hồng)</b> → Ưu tiên 2: <b>Link TikTok Shop</b> · Chấm điểm AI &amp; Gợi ý KOC 4 trọng số</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <a href="https://partner.tiktokshop.com/affiliate-cmp/product" target="_blank" rel="noopener noreferrer" class="btn btn-xs" style="background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.25)">🟠 Mở Partner Sản phẩm ↗</a>
            <button type="button" class="btn btn-xs" style="background:#10b981;color:#fff;border-color:#10b981;font-weight:700" onclick="setView('tap')">🔗 Kho 31.195 Link TAP</button>
            <button type="button" class="btn btn-xs" style="background:rgba(255,255,255,.14);color:#fff;border-color:rgba(255,255,255,.25)" onclick="openProductModal()">+ Thêm SP mới</button>
          </div>
        </div>

        <form class="storefront-search" onsubmit="window.PHS_STORE.submitTikTokSearch(event)" style="display:flex;gap:8px;flex-wrap:wrap">
          <input id="storefrontSearchInput" class="form-control" style="flex:1 1 220px;min-width:0;max-width:100%;background:#fff;color:#111827;font-size:16px;padding:10px 14px;border-radius:10px"
            value="${esc(state.query)}"
            placeholder="Tìm tên SP, mã Product ID, từ khóa hoặc nhu cầu AI (VD: 'trị mụn dầu', 'dọn bếp', 'quà Tết <300k')..."
            oninput="window.PHS_STORE.onQueryInput(this.value)">
          <button type="submit" class="btn btn-primary" ${state.tiktokLoading ? 'disabled' : ''}>
            ${state.tiktokLoading ? 'Đang tìm trên TikTok Shop…' : 'Tìm trên TikTok Shop'}
          </button>
          <button type="button" class="btn" onclick="window.PHS_STORE.submitSearch()" style="background:#f59e0b;border-color:#f59e0b;color:#111827;font-weight:800;padding:10px 18px" ${state.tapLiveLoading ? 'disabled' : ''}>
            ${state.tapLiveLoading ? '⏳ Đang quét TAP...' : '🔍 Tìm & Quét Kho TAP'}
          </button>
          ${state.query ? `<button type="button" class="btn" style="background:#374151;color:#fff;border-color:#4b5563" onclick="window.PHS_STORE.clearSearch()">Xóa</button>` : ''}
        </form>
        <div role="status" style="font-size:13px;color:#fff;margin-top:8px">${esc(state.searchStatus)}</div>
        ${state.tiktokNextPage ? `<button type="button" class="btn btn-xs" onclick="window.PHS_STORE.submitTikTokSearch(null, true)" ${state.tiktokLoading ? 'disabled' : ''}>Tải thêm từ TikTok Shop</button>` : ''}

        <!-- Thanh phân loại khám phá nhanh (Mục 2) -->
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
          ${tabBtn('all', '🔥 Tất cả', allItems.length)}
          ${tabBtn('bestseller', '🏆 Bán chạy')}
          ${tabBtn('trending', '📈 Xu hướng')}
          ${tabBtn('new', '✨ SP Mới')}
          ${tabBtn('seasonal', '🎄 Mùa vụ')}
          ${tabBtn('favorite', '❤️ Yêu thích', state.favIds.size)}
          ${tabBtn('potential', '⭐ Tiềm năng Team', state.potentialIds.size)}
          ${tabBtn('running', '🚀 Đang chạy')}
          ${tabBtn('stop', '⛔ Cần dừng')}
        </div>
      </div>

      <!-- BỘ LỌC AFFILIATE 9 TIÊU CHÍ + SẮP XẾP (MỤC 4) -->
      <div class="card" style="padding:12px 14px;margin-bottom:14px">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          <span style="font-size:12px;font-weight:800;color:var(--text-3)">Lọc nhanh Affiliate:</span>
          ${chipToggle(state.fComm10, 'HH cơ bản > 10%', 'window.PHS_STORE.toggleFlag("fComm10")')}
          ${chipToggle(state.fAds3, 'HH Ads > 3%', 'window.PHS_STORE.toggleFlag("fAds3")')}
          ${chipToggle(state.fHasTap, '✓ Có Link TAP (UT1)', 'window.PHS_STORE.toggleFlag("fHasTap")')}
          ${chipToggle(state.fFreeSample, '🎁 Free Sample', 'window.PHS_STORE.toggleFlag("fFreeSample")')}
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:8px">
          <select class="filter-select" onchange="window.PHS_STORE.setFilter('category',this.value)">
            <option value="">Ngành hàng (${categories.length})</option>
            ${categories.map(c => `<option value="${esc(c)}" ${state.category === c ? 'selected' : ''}>${esc(c.slice(0, 36))}</option>`).join('')}
          </select>
          <select class="filter-select" onchange="window.PHS_STORE.setFilter('priceRange',this.value)">
            <option value="">Mọi mức giá</option>
            <option value="lt100" ${state.priceRange === 'lt100' ? 'selected' : ''}>Dưới 100K</option>
            <option value="100_300" ${state.priceRange === '100_300' ? 'selected' : ''}>100K – 300K (Dễ mua)</option>
            <option value="300_500" ${state.priceRange === '300_500' ? 'selected' : ''}>300K – 500K</option>
            <option value="gt500" ${state.priceRange === 'gt500' ? 'selected' : ''}>Trên 500K</option>
          </select>
          <select class="filter-select" onchange="window.PHS_STORE.setFilter('shopTrust',this.value)">
            <option value="">Mọi độ uy tín Shop</option>
            <option value="high" ${state.shopTrust === 'high' ? 'selected' : ''}>⭐ Shop uy tín cao (≥4.7★)</option>
            <option value="tap_stable" ${state.shopTrust === 'tap_stable' ? 'selected' : ''}>✓ Shop TAP + Ads &gt;3% ổn định</option>
          </select>
          <select class="filter-select" onchange="window.PHS_STORE.setFilter('competition',this.value)">
            <option value="">Mức cạnh tranh</option>
            <option value="low" ${state.competition === 'low' ? 'selected' : ''}>🟢 Cạnh tranh thấp (Dễ đánh)</option>
            <option value="medium" ${state.competition === 'medium' ? 'selected' : ''}>🟡 Trung bình</option>
            <option value="high" ${state.competition === 'high' ? 'selected' : ''}>🔴 Cạnh tranh cao</option>
          </select>
          <select class="filter-select" onchange="window.PHS_STORE.setFilter('targetKocId',this.value)" style="${state.targetKocId ? 'border-color:#dc2626;font-weight:700' : ''}">
            <option value="">🎯 Lọc SP hợp tệp KOC...</option>
            ${careKocs.map(k => `<option value="${esc(k.id)}" ${state.targetKocId === k.id ? 'selected' : ''}>${esc(k.name)} (${esc((k.niche || 'Chưa có ngành').slice(0, 24))})</option>`).join('')}
          </select>
          <select class="filter-select" onchange="window.PHS_STORE.setFilter('sortBy',this.value)">
            <option value="score" ${state.sortBy === 'score' ? 'selected' : ''}>Sắp xếp: Tiềm năng AI cao nhất</option>
            <option value="comm" ${state.sortBy === 'comm' ? 'selected' : ''}>Sắp xếp: Hoa hồng cao nhất</option>
            <option value="sold" ${state.sortBy === 'sold' ? 'selected' : ''}>Sắp xếp: Lượt bán cao nhất</option>
            <option value="price_asc" ${state.sortBy === 'price_asc' ? 'selected' : ''}>Sắp xếp: Giá thấp → cao</option>
            <option value="price_desc" ${state.sortBy === 'price_desc' ? 'selected' : ''}>Sắp xếp: Giá cao → thấp</option>
          </select>
        </div>
      </div>

      <!-- THÔNG TIN SỐ LƯỢNG & LƯỚI THẺ SẢN PHẨM KIỂU TIKTOK SHOP (2-4 CỘT) -->
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:13px;color:var(--text-2);flex-wrap:wrap;gap:6px">
        <div>Đang hiển thị <b>${filtered.length}</b> sản phẩm ${state.targetKocId ? '· <b>Đã xếp hạng độ khớp theo tệp KOC đang chọn</b>' : ''}</div>
        <button type="button" class="btn btn-xs" onclick="window.PHS_STORE.resetFilters()">↺ Đặt lại bộ lọc</button>
      </div>

      ${filtered.length === 0 ? `
        <div class="card"><div class="empty-state">
          <div style="font-size:34px;margin-bottom:6px">🛍️</div>
          <h3>Chưa tìm thấy sản phẩm khớp bộ lọc</h3>
          <p>Thử nới lỏng bộ lọc, tìm bằng nhu cầu khác hoặc bấm <b>"🔍 Tìm & Quét Kho TAP"</b> / <b>"+ Thêm SP mới"</b>.</p>
          <button type="button" class="btn btn-primary" onclick="window.PHS_STORE.resetFilters()">Xem lại tất cả sản phẩm</button>
        </div></div>
      ` : `
        <div class="storefront-grid">
          ${filtered.slice(0, 60).map(it => {
            const isFav = state.favIds.has(it.id);
            const isPot = state.potentialIds.has(it.id);
            return `
              <div class="card" style="padding:0;overflow:hidden;display:flex;flex-direction:column;transition:transform .15s;border:1px solid var(--border)">
                <!-- Ảnh sản phẩm lớn kiểu sàn TMĐT -->
                <div onclick="window.PHS_STORE.openDetail('${esc(it.id)}')" style="position:relative;aspect-ratio:1/1;background:#f3f4f6;cursor:pointer;overflow:hidden;display:flex;align-items:center;justify-content:center">
                  ${it.imageUrl
                    ? `<img src="${esc(it.imageUrl)}" alt="${esc(it.name)}" style="width:100%;height:100%;object-fit:cover" loading="lazy" onerror="this.style.display='none'">`
                    : `<span style="font-size:38px;opacity:.45">🛍️</span>`}
                  <div style="position:absolute;top:8px;left:8px;display:flex;flex-direction:column;gap:4px">
                    ${it.hasTap
                      ? `<span class="badge badge-success" style="font-size:10.5px;box-shadow:0 2px 6px rgba(0,0,0,.18)">✓ TAP UT1${it.tapComm ? ' ' + it.tapComm + '%' : ''}</span>`
                      : `<span class="badge badge-neutral" style="font-size:10px;background:rgba(17,24,39,.75);color:#fff">TikTok Shop</span>`}
                    ${it.yellowWarning ? `<span class="badge badge-warning" style="font-size:10px">⚠️ Lưu ý vàng</span>` : ''}
                    ${it.hasFreeSample ? `<span class="badge badge-primary" style="font-size:10px">🎁 Free Sample</span>` : ''}
                  </div>
                  <div style="position:absolute;top:8px;right:8px;display:flex;flex-direction:column;gap:4px">
                    <span class="badge badge-warning num" style="font-size:10.5px;font-weight:800;box-shadow:0 2px 6px rgba(0,0,0,.2)">AI ${it.score}đ</span>
                    ${it._kocFit ? `<span class="badge badge-danger num" style="font-size:10px">Hợp ${it._kocFit}%</span>` : ''}
                  </div>
                </div>

                <!-- Thông tin thẻ -->
                <div style="padding:10px 11px;display:flex;flex-direction:column;flex:1;gap:6px">
                  <div onclick="window.PHS_STORE.openDetail('${esc(it.id)}')" style="font-weight:700;font-size:13px;line-height:1.35;cursor:pointer;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:35px">
                    ${esc(it.name)}
                  </div>

                  <div style="display:flex;align-items:baseline;justify-content:space-between;gap:6px" class="num">
                    <span style="font-size:15.5px;font-weight:900;color:#dc2626">${it.price ? fmtMoney(it.price) : 'Chưa có giá'}</span>
                    <span style="font-size:11px;color:var(--text-3)">${it.soldCount ? 'Đã bán ' + fmtCompact(it.soldCount) : (it.rating ? it.rating + '★' : '')}</span>
                  </div>

                  <div style="display:flex;gap:5px;flex-wrap:wrap" class="num">
                    <span class="badge ${it.bestComm > 10 ? 'badge-success' : 'badge-neutral'}" style="font-size:11px">HH ${it.bestComm ? it.bestComm + '%' : '—'}</span>
                    <span class="badge ${it.adsComm > 3 ? 'badge-primary' : 'badge-neutral'}" style="font-size:11px">Ads ${it.adsComm ? it.adsComm + '%' : '—'}</span>
                    ${it.origin === 'tiktok_live' ? '<span class="badge badge-primary">TikTok Shop</span>' : ''}
                    ${it.statusBucket === 'scale' ? '<span class="badge badge-success" style="font-size:10px">🚀 Đang chạy</span>' : it.statusBucket === 'stop' ? '<span class="badge badge-danger" style="font-size:10px">⛔ Dừng</span>' : ''}
                  </div>

                  <div style="font-size:11.5px;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                    🏪 ${esc(it.shopName || it.category || 'Chưa rõ Shop')}
                  </div>

                  <div class="storefront-card-actions" style="display:flex;gap:5px;margin-top:auto;padding-top:6px;border-top:1px solid var(--border)">
                    <button type="button" class="btn btn-xs ${isFav ? 'btn-danger' : ''}" title="Yêu thích cá nhân" onclick="window.PHS_STORE.toggleFav('${esc(it.id)}')">${isFav ? '❤️' : '🤍'}</button>
                    <button type="button" class="btn btn-xs ${isPot ? 'btn-warning' : ''}" title="SP Tiềm năng dùng chung Team" onclick="window.PHS_STORE.togglePotential('${esc(it.id)}')">${isPot ? '⭐' : '☆'}</button>
                    <button type="button" class="btn btn-xs" style="flex:1" onclick="window.PHS_STORE.openDetail('${esc(it.id)}')">Chi tiết</button>
                    <button type="button" class="btn btn-xs btn-primary" onclick="window.PHS_STORE.openAssignKocsModal('${esc(it.id)}')">+ KOC</button>
                  </div>
                </div>
              </div>`;
          }).join('')}
        </div>
      `}
    `;
  }

  /* --------------------------------------------------------------------------
     LIVE TAP CHECK & PUBLIC CONTROLLER API
     -------------------------------------------------------------------------- */
  async function queryLiveTapIfAvailable(q) {
    if (typeof window.callTapApi !== 'function') throw new Error('Chưa kết nối Kho TAP.');
    const res = await window.callTapApi({ action: 'tap_search', q: q || '', limit: 30 });
    if (!Array.isArray(res?.items)) throw new Error('Kho TAP trả về dữ liệu không hợp lệ.');
    return res.items.map(it => ({
    id: 'tap_' + (it.productId || it.sku || Math.random().toString(36).slice(2, 8)),
    productId: it.productId || '',
    sku: it.sku || it.productId || '',
    name: it.name || it.productName || 'SP Link TAP',
    category: it.campaign || '',
    price: Number(it.price || 0) || 0,
    imageUrl: it.imageUrl || '',
    shopName: it.shopName || '',
    tapLink: String(it.tapLink || it.link || '').trim(),
    tapCommPct: Number(it.tapPct || it.commPct || 0) || 0,
    tapAdsPct: Number(it.adsPct || 0) || 0,
    tapCampaign: it.campaign || '',
    yellowWarning: Boolean(it.yellowWarning || it.warningNote),
    warningNote: it.warningNote || ''
    }));
  }

  window.PHS_STORE = {
    renderView: renderStorefrontView,
    submitTikTokSearch: async (event, more = false) => {
      event?.preventDefault();
      const input = document.getElementById('storefrontSearchInput');
      const query = (input?.value ?? state.query).trim();
      if (more && (!state.tiktokNextPage || state.tiktokLoading)) return;
      if (!more) clearTapSearch();
      const request = ++tapSearchRequest;
      state.query = query;
      state.tiktokLoading = Boolean(query);
      state.searchStatus = query ? '' : 'Nhập tên sản phẩm để tìm trên TikTok Shop.';
      window.renderApp?.();
      if (!query) return;
      try {
        if (!window.PHS_SB?.isConfigured()) throw new Error('Cần kết nối và đăng nhập Supabase.');
        const result = await window.PHS_SB.searchTikTokProducts(query, state.tiktokNextPage);
        if (request !== tapSearchRequest) return;
        const products = new Map(state.tiktokItems.map(product => [product.productId, product]));
        result.items.forEach(product => products.set(product.productId, product));
        state.tiktokItems = [...products.values()];
        state.tiktokNextPage = result.nextPageToken;
        state.searchStatus = state.tiktokItems.length
          ? `TikTok Shop Affiliate trả về ${state.tiktokItems.length} sản phẩm.`
          : 'TikTok Shop Affiliate không tìm thấy sản phẩm phù hợp.';
      } catch (error) {
        if (request === tapSearchRequest) {
          state.searchStatus = error.status === 404
            ? 'Quản trị viên cần triển khai kết nối TikTok Shop trên Supabase.'
            : error.message;
        }
      } finally {
        if (request === tapSearchRequest) {
          state.tiktokLoading = false;
          window.renderApp?.();
        }
      }
    },
    onQueryInput: (val) => {
      state.query = val || '';
      clearTapSearch();
      if (typeof window.renderApp === 'function') window.renderApp();
      const el = document.getElementById('storefrontSearchInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    },
    submitSearch: async (e) => {
      if (e) e.preventDefault();
      const inp = document.getElementById('storefrontSearchInput');
      state.query = (inp ? inp.value : state.query).trim();
      clearTapSearch();
      if (!state.query) { if (typeof window.renderApp === 'function') window.renderApp(); return; }
      const request = tapSearchRequest;
      state.tapLiveLoading = true;
      if (typeof window.renderApp === 'function') window.renderApp();
      try {
        const tapItems = await queryLiveTapIfAvailable(state.query);
        if (request !== tapSearchRequest) return;
        state.tapLiveItems = tapItems;
        state.searchStatus = tapItems.length
          ? `Kho TAP trả về ${tapItems.length} sản phẩm.`
          : 'Kho TAP không tìm thấy sản phẩm phù hợp.';
      } catch (error) {
        if (request === tapSearchRequest) state.searchStatus = 'Không thể tra Kho TAP. ' + error.message;
      } finally {
        if (request === tapSearchRequest) {
          state.tapLiveLoading = false;
          if (typeof window.renderApp === 'function') window.renderApp();
        }
      }
    },
    clearSearch: () => { state.query = ''; clearTapSearch(); if (typeof window.renderApp === 'function') window.renderApp(); },
    setTab: (t) => { state.tab = t; if (typeof window.renderApp === 'function') window.renderApp(); },
    toggleFlag: (k) => { state[k] = !state[k]; if (typeof window.renderApp === 'function') window.renderApp(); },
    setFilter: (k, v) => { state[k] = v; if (typeof window.renderApp === 'function') window.renderApp(); },
    resetFilters: () => {
      state.query = ''; state.tab = 'all'; state.category = '';
      clearTapSearch();
      state.fComm10 = false; state.fAds3 = false; state.fHasTap = false; state.fFreeSample = false;
      state.priceRange = ''; state.shopTrust = ''; state.competition = ''; state.targetKocId = ''; state.sortBy = 'score';
      if (typeof window.renderApp === 'function') window.renderApp();
    },
    toggleFav: (id, reopen) => {
      if (state.favIds.has(id)) state.favIds.delete(id); else state.favIds.add(id);
      saveIdSet(FAV_KEY, state.favIds);
      if (typeof window.renderApp === 'function') window.renderApp();
      if (reopen) openProductDetailModal(id);
    },
    togglePotential: (id, reopen) => {
      if (state.potentialIds.has(id)) state.potentialIds.delete(id); else state.potentialIds.add(id);
      saveIdSet(TEAM_POT_KEY, state.potentialIds);
      if (typeof window.renderApp === 'function') window.renderApp();
      if (reopen) openProductDetailModal(id);
    },
    openDetail: openProductDetailModal,
    saveToVault: (id) => {
      const it = findItemById(id);
      if (!it) return;
      saveItemToVault(it);
      if (typeof window.showToast === 'function') window.showToast(`💾 Đã lưu "${it.name}" vào Kho sản phẩm chung trên Supabase!`, 'success');
      if (typeof window.renderApp === 'function') window.renderApp();
      openProductDetailModal(id);
    },
    setStatusBucket: (id, bucket) => {
      const it = findItemById(id);
      if (!it) return;
      saveItemToVault(it, bucket);
      const lbl = bucket === 'scale' ? '🚀 Đang chạy / Đẩy mạnh' : bucket === 'stop' ? '⛔ Cần dừng' : '🧪 Tiềm năng / Thử nghiệm';
      if (typeof window.showToast === 'function') window.showToast(`Đã đánh dấu "${it.name}" → ${lbl}!`, 'success');
      if (typeof window.renderApp === 'function') window.renderApp();
      openProductDetailModal(id);
    },
    checkTapForItem: async (id) => {
      const it = findItemById(id);
      if (!it) return;
      let items;
      try {
        items = await queryLiveTapIfAvailable(it.productId || it.sku || it.name.slice(0, 35));
      } catch (error) {
        window.showToast?.('Không thể tra Kho TAP. ' + error.message, 'warning');
        return;
      }
      const match = items.find(candidate => {
        if (!candidate.tapLink) return false;
        if (it.productId && candidate.productId) return String(it.productId) === String(candidate.productId);
        return Boolean(it.sku && candidate.sku && String(it.sku) === String(candidate.sku));
      });
      if (match) {
        it.tapLink = match.tapLink;
        it.tapComm = match.tapCommPct || it.tapComm;
        it.adsComm = match.tapAdsPct || it.adsComm;
        it.tapCampaign = match.tapCampaign || it.tapCampaign;
        it.hasTap = true;
        saveItemToVault(it);
        if (typeof window.showToast === 'function') window.showToast(`✅ Đã khớp Link TAP Ưu tiên 1 (${it.tapComm}%) cho "${it.name}"!`, 'success');
        openProductDetailModal(id);
      } else {
        if (typeof window.showToast === 'function') window.showToast('Chưa tìm thấy sản phẩm khớp trên Kho TAP. Tạm dùng Link TikTok Shop (UT2) hoặc mở mục Kho Link TAP để tra thủ công.', 'warning');
      }
    },
    runGeminiHooks: (id) => {
      const it = findItemById(id);
      if (it) runGeminiProductIdeas(it);
    },
    openAssignKocsModal,
    submitAssignKocs
  };
})();
