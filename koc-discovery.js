/* ============================================================================
   Trang Trần — KOC Affiliate Hub (v7.2.0)
   CÔNG CỤ TÌM KIẾM & KHÁM PHÁ KOC TRỰC TIẾP (KIỂU TIKTOK)
   - Tìm trực tiếp bằng TikTok ID (@username), Channel ID, Link kênh, Tên, Từ khóa
   - Hỗ trợ tìm nhiều KOC liên tiếp (hàng đợi + lịch sử tìm gần đây)
   - Xem trước hồ sơ 5 phần A–E (100% minh bạch nguồn, không bịa số liệu)
   - AI tự động phân tích 8 câu hỏi chiến lược (chế độ xác thực + Gemini AI)
   - Bộ lọc 9 tiêu chí đầy đủ & Nút "+ THÊM KOC" kèm lịch sử cập nhật định kỳ
   ============================================================================ */
(function () {
  'use strict';

  const RECENT_KEY = 'tt_koc_discovery_recent_v1';
  const LIVE_API_KEY_STORAGE = 'tt_koc_live_api_cfg_v1';

  function getLiveApiCfg() {
    try { return JSON.parse(localStorage.getItem(LIVE_API_KEY_STORAGE) || '{}') || {}; }
    catch (_) { return {}; }
  }
  function saveLiveApiCfg(obj) {
    try { localStorage.setItem(LIVE_API_KEY_STORAGE, JSON.stringify(obj || {})); } catch (_) {}
  }

  const state = {
    query: '',
    batchMode: false,
    batchText: '',
    loading: false,
    error: '',
    liveCandidate: null,      // Ho so xem truoc cua ID vua tra truc tiep
    previewId: '',            // ID ho so dang xem truoc chi tiet (local hoac live)
    showFilters: true,
    showApiGuide: false,
    aiLoading: false,
    aiGeminiText: '',
    aiGeminiFor: '',
    filters: {
      niche: '',
      followers: '',
      avgViews: '',
      er: '',
      gmv: '',
      gender: '',
      age: '',
      region: '',
      growth: '',
      salesPower: ''
    },
    recent: loadRecent()
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function normVi(s) {
    return String(s || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/@/g, '').trim();
  }

  function parseHandle(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/tiktok\.com\/@([A-Za-z0-9._-]+)/i);
    if (m) return '@' + m[1];
    const clean = s.replace(/^@+/, '').replace(/\s+/g, '');
    if (/^[A-Za-z0-9._-]{2,40}$/.test(clean) && !/\s/.test(s)) return '@' + clean;
    return '';
  }

  function parseFollowersCount(val) {
    if (typeof val === 'number' && !isNaN(val)) return Math.round(val);
    const s = String(val || '').trim().toUpperCase().replace(/,/g, '.');
    const m = s.match(/(\d+(?:\.\d+)?)\s*([KMB])?/);
    if (!m) return 0;
    let n = parseFloat(m[1]) || 0;
    if (m[2] === 'K') n *= 1e3;
    else if (m[2] === 'M') n *= 1e6;
    else if (m[2] === 'B') n *= 1e9;
    return Math.round(n);
  }

  function fmtCompact(n) {
    const num = Number(n);
    if (!num || isNaN(num) || num <= 0) return '';
    if (num >= 1e9) return (Math.round(num / 1e8) / 10) + 'B';
    if (num >= 1e6) return (Math.round(num / 1e5) / 10) + 'M';
    if (num >= 1e3) return (Math.round(num / 100) / 10) + 'K';
    return String(Math.round(num));
  }

  function fmtMoneyVnd(n) {
    const num = Number(n);
    if (!num || isNaN(num) || num <= 0) return '';
    if (num >= 1e9) return (Math.round(num / 1e7) / 100) + ' tỷ đ';
    if (num >= 1e6) return (Math.round(num / 1e5) / 10) + ' tr đ';
    return num.toLocaleString('vi-VN') + 'đ';
  }

  function tierFromCount(n) {
    if (!n || n <= 0) return '';
    if (n >= 500000) return 'Macro';
    if (n >= 100000) return 'Mid';
    if (n >= 30000) return 'Micro';
    return 'Nano';
  }

  function loadRecent() {
    try {
      const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(a) ? a.slice(0, 10) : [];
    } catch (_) { return []; }
  }

  function pushRecent(q) {
    const clean = String(q || '').trim();
    if (!clean) return;
    state.recent = [clean, ...state.recent.filter(x => x.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(state.recent)); } catch (_) {}
  }

  function noData(reason) {
    return `<span style="color:var(--text-3);font-style:italic" title="${esc(reason || 'Chưa có nguồn dữ liệu xác thực')}">Chưa có dữ liệu</span>`;
  }

  /* --------------------------------------------------------------------------
     NORMALIZE ANY KOC / FEE RECORD INTO UNIFIED 5-SECTION (A-E) PROFILE MODEL
     -------------------------------------------------------------------------- */
  function buildUnifiedProfile(koc, fee) {
    const fCount = parseFollowersCount(koc.followerCount || koc.followers || (fee && fee.followers));
    const hearts = Number(koc.heartCount || 0) || 0;
    const videos = Number(koc.videoCount || 0) || 0;
    const avgViews = Number(koc.avgViews || (koc.growth && koc.growth.avgViews) || 0) || 0;
    const er = (koc.growth && koc.growth.avgEngagementRate !== null && koc.growth.avgEngagementRate !== undefined && koc.growth.avgEngagementRate !== '')
      ? Number(koc.growth.avgEngagementRate) : null;
    const avgEngagement = (avgViews > 0 && er !== null) ? Math.round(avgViews * er / 100)
      : (videos > 0 && hearts > 0 ? Math.round(hearts / videos) : null);

    // Tinh toc do tang truong follower THAT tu >= 2 moc growthHistory
    const hist = Array.isArray(koc.growthHistory) ? koc.growthHistory.filter(h => Number(h.followers || 0) > 0) : [];
    let followerGrowthPct = null;
    if (hist.length >= 2) {
      const firstF = Number(hist[0].followers);
      const lastF = Number(hist[hist.length - 1].followers);
      if (firstF > 0) followerGrowthPct = Math.round(((lastF - firstF) / firstF) * 1000) / 10;
    }

    const pc = koc.partCompass || {};
    const gmv = Number(pc.gmv || (koc.growth && (koc.growth.gmv || koc.growth.prevGmv)) || 0) || 0;
    const liveGmv = Number(pc.liveGmv || (koc.growth && koc.growth.liveGmv) || 0) || 0;
    const itemsSold = Number(pc.itemsSold || (koc.growth && koc.growth.itemsSold) || 0) || 0;
    const orders = Number(pc.orders || (koc.growth && koc.growth.orders) || 0) || 0;
    const convRate = (pc.conversionRate !== undefined && pc.conversionRate !== null && pc.conversionRate !== '') ? Number(pc.conversionRate) : null;

    // Extract estCommission from note if real Partner Center note exists
    let estComm = Number(pc.estCommission || 0) || 0;
    if (!estComm && koc.note) {
      const m = String(koc.note).match(/HH ước tính\s*([\d.,]+)\s*đ/i);
      if (m) estComm = Number(m[1].replace(/[.,]/g, '')) || 0;
    }

    const persona = koc.persona || {};
    const topVideos = Array.isArray(koc.topVideos) ? koc.topVideos : [];
    const handleClean = koc.handle ? (String(koc.handle).startsWith('@') ? String(koc.handle) : '@' + koc.handle) : '';

    return {
      id: koc.id || ('live_' + normVi(handleClean || koc.name)),
      inSystem: Boolean(koc._inSystem !== false && koc.id && !String(koc.id).startsWith('live_')),
      kocGroup: koc.kocGroup || '',
      staffId: koc.staffId || '',
      // A. Thong tin co ban
      name: koc.name || handleClean || 'Chưa rõ tên',
      handle: handleClean,
      channelId: koc.channelId || '',
      avatarUrl: koc.avatarUrl || (fee && fee.avatarUrl) || '',
      channelUrl: koc.channelUrl || (handleClean ? `https://www.tiktok.com/${handleClean}` : ''),
      bio: koc.bio || (koc.extra && koc.extra.bio) || '',
      accountCreatedAt: koc.accountCreatedAt || '',
      // B. Chi so kenh
      followerCount: fCount || null,
      followersText: koc.followers || fmtCompact(fCount) || '',
      tier: koc.tier || tierFromCount(fCount),
      heartCount: hearts || null,
      videoCount: videos || null,
      avgViews: avgViews || null,
      avgEngagement,
      engagementRate: er,
      followerGrowthPct,
      postingFrequency: koc.postingFrequency || '',
      // C. Phan tich noi dung
      niche: koc.niche || (fee && fee.category) || '',
      topics: persona.interests || '',
      style: persona.strengths || '',
      topVideos,
      trendingVideos: topVideos.filter(v => Number(v.views || 0) >= 100000),
      recurringProducts: persona.recurringProducts || '',
      sellingAbility: gmv >= 100000000 ? 'Đã chứng minh bán rất tốt (GMV ≥ 100tr)'
        : gmv > 0 ? `Đã phát sinh doanh số (${fmtMoneyVnd(gmv)})`
        : (fee && fee.sharePct ? `Đang liên kết Affiliate Share ${fee.sharePct}%` : ''),
      // D. Phan tich tep khach hang
      genderSplit: persona.genderSplit || '',
      ageRange: persona.ageRange || '',
      region: persona.region || '',
      interests: persona.interests || '',
      behavior: persona.behavior || '',
      targetAudience: persona.targetAudience || '',
      // E. Phan tich thuong mai
      gmv: gmv || null,
      liveGmv: liveGmv || null,
      orders: orders || null,
      itemsSold: itemsSold || null,
      categoryRevenue: pc.categoryRevenue || '',
      topSellingProducts: pc.topSellingProducts || '',
      sharePct: koc.sharePct || (fee && fee.sharePct) || '',
      feeEndDate: koc.feeEndDate || (fee && fee.feeEndDate) || '',
      estCommission: estComm || null,
      conversionRate: convRate,
      // Meta
      sourceLabel: koc.syncSource || (fee ? 'TikTok Shop Partner Center' : 'Chưa xác minh'),
      growthHistory: hist,
      rawKoc: koc
    };
  }

  function getAllDiscoveryProfiles() {
    const db = window.db || {};
    const kocs = Array.isArray(db.kocs) ? db.kocs : [];
    const fees = Array.isArray(db.feeAgreements) ? db.feeAgreements : [];
    const feeByHandle = {};
    fees.forEach(f => {
      const k = normVi(f.handle);
      if (k) feeByHandle[k] = f;
    });

    const list = [];
    const seen = new Set();
    kocs.forEach(k => {
      const nh = normVi(k.handle);
      if (nh) seen.add(nh);
      list.push(buildUnifiedProfile(k, nh ? feeByHandle[nh] : null));
    });

    // Include Partner Share % KOCs not yet in db.kocs as discoverable Partner profiles
    fees.forEach(f => {
      const nh = normVi(f.handle);
      if (!nh || seen.has(nh)) return;
      seen.add(nh);
      list.push(buildUnifiedProfile({
        id: 'fee_' + f.id,
        _inSystem: false,
        name: f.name || f.handle,
        handle: f.handle,
        avatarUrl: f.avatarUrl || '',
        followers: f.followers || '',
        niche: f.category || '',
        sharePct: f.sharePct || '',
        feeEndDate: f.feeEndDate || '',
        syncSource: 'TikTok Shop Partner (Share %)',
        note: f.remarks || ''
      }, f));
    });

    return list;
  }

  /* --------------------------------------------------------------------------
     LIVE LOOKUP ENGINE (4 TRANSPARENT LEGAL TIERS — ZERO FABRICATION)
     -------------------------------------------------------------------------- */
  async function lookupSingleKoc(rawInput) {
    const input = String(rawInput || '').trim();
    if (!input) return null;
    const handle = parseHandle(input);
    const normIn = normVi(handle || input);

    // Tier 1: Verified internal Supabase database (kocs + feeAgreements)
    const all = getAllDiscoveryProfiles();
    const hit = all.find(p =>
      (normIn && normVi(p.handle) === normIn) ||
      (normIn && normVi(p.channelId) === normIn) ||
      (normIn && normVi(p.name) === normIn)
    );
    if (hit) {
      return hit;
    }

    // Build blank honest shell for new external TikTok ID
    const cleanH = handle || ('@' + input.replace(/^@+/, '').replace(/\s+/g, ''));
    const channelUrl = `https://www.tiktok.com/${cleanH}`;
    let live = {
      id: 'live_' + normVi(cleanH),
      _inSystem: false,
      name: cleanH.replace(/^@/, ''),
      handle: cleanH,
      channelUrl,
      avatarUrl: '',
      bio: '',
      followers: '',
      followerCount: 0,
      heartCount: 0,
      videoCount: 0,
      tier: '',
      niche: '',
      topVideos: [],
      syncSource: 'Chưa kết nối API ngoài (Tra cứu ID trực tiếp)'
    };

    // Tier 2 & 3: Supabase Edge Function `koc-live-lookup` (SearchAPI.io / Apify / TikTok Display API / Legal Provider)
    let needsApiKey = false;
    let lookupErrors = [];
    if (window.PHS_SB && window.PHS_SB.isConfigured()) {
      try {
        const cfg = window.PHS_SB.getConfig();
        const localApi = getLiveApiCfg();
        const resp = await fetch(`${cfg.url}/functions/v1/koc-live-lookup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'apikey': cfg.anonKey },
          body: JSON.stringify({
            input: cleanH,
            searchApiKey: localApi.searchApiKey || '',
            apifyToken: localApi.apifyToken || '',
            providerEndpoint: localApi.providerEndpoint || '',
            providerApiKey: localApi.providerApiKey || '',
            providerHost: localApi.providerHost || ''
          })
        });
        if (resp.ok) {
          const j = await resp.json();
          if (j && j.needsApiKey) needsApiKey = true;
          if (j && Array.isArray(j.errors) && j.errors.length) lookupErrors = j.errors;
          if (j && j.ok && j.foundLive && j.profile) {
            const pr = j.profile;
            live = Object.assign(live, {
              name: pr.name || live.name,
              handle: pr.handle || live.handle,
              channelId: pr.channelId || '',
              avatarUrl: pr.avatarUrl || '',
              bio: pr.bio || '',
              accountCreatedAt: pr.accountCreatedAt || '',
              followers: pr.followers || '',
              followerCount: pr.followerCount || 0,
              tier: pr.tier || '',
              heartCount: pr.heartCount || 0,
              videoCount: pr.videoCount || 0,
              avgViews: pr.avgViews || 0,
              growth: { avgViews: pr.avgViews || 0, avgEngagementRate: pr.engagementRate ?? null },
              topVideos: Array.isArray(pr.topVideos) ? pr.topVideos : [],
              syncSource: pr.source || 'TikTok Live (Supabase Edge Function)'
            });
          }
        }
      } catch (err) {
        lookupErrors.push(String(err.message || err));
      }
    }
    live._needsApiKey = needsApiKey;
    live._lookupErrors = lookupErrors;

    // Tier 4: Official TikTok oEmbed (works cleanly when user pastes a TikTok video link)
    if (input.includes('/video/')) {
      try {
        const oe = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(input)}`);
        if (oe.ok) {
          const d = await oe.json();
          if (d && d.author_name) {
            live.name = d.author_name;
            if (d.author_url) {
              live.channelUrl = d.author_url;
              const mh = d.author_url.match(/tiktok\.com\/(@[A-Za-z0-9._-]+)/i);
              if (mh) live.handle = mh[1];
            }
            live.topVideos = [{ title: d.title || 'Video TikTok', url: input, thumbnailUrl: d.thumbnail_url || '', views: null }];
            live.syncSource = 'TikTok oEmbed Chính thức';
          }
        }
      } catch (_) {}
    }

    return buildUnifiedProfile(live, null);
  }

  /* --------------------------------------------------------------------------
     SECTION 3: HONEST 8-QUESTION AI ANALYSIS (STRICTLY FROM VERIFIED FIELDS)
     -------------------------------------------------------------------------- */
  function buildHonestAnalysis(p) {
    const products = (window.db && Array.isArray(window.db.products)) ? window.db.products : [];
    const nNorm = normVi(p.niche);
    const matchedProds = nNorm
      ? products.filter(pr => {
          const pn = normVi((pr.category || '') + ' ' + (pr.name || ''));
          const tokens = nNorm.split(/[\s,()&-]+/).filter(t => t.length >= 3);
          return tokens.some(t => pn.includes(t));
        }).slice(0, 4)
      : [];

    const strengths = [];
    const weaknesses = [];
    if (p.gmv && p.gmv >= 500000000) strengths.push(`Doanh số thương mại đã chứng minh rất mạnh: GMV ${fmtMoneyVnd(p.gmv)}${p.itemsSold ? ` (${p.itemsSold.toLocaleString('vi-VN')} SP bán)` : ''}.`);
    else if (p.gmv && p.gmv > 0) strengths.push(`Đã có doanh số TikTok Shop xác thực (${fmtMoneyVnd(p.gmv)}).`);
    else weaknesses.push('Chưa có dữ liệu GMV/đơn hàng xác thực — cần kết nối TikTok Shop Partner hoặc nạp CSV PART.');

    if (p.followerCount && p.followerCount >= 100000) strengths.push(`Tệp theo dõi lớn (${p.followersText} followers · hạng ${p.tier}).`);
    else if (p.followerCount && p.followerCount >= 30000) strengths.push(`Quy mô Micro ổn định (${p.followersText} followers), dễ đàm phán mẫu & đẩy video.`);
    else if (p.followerCount) weaknesses.push(`Tệp follower còn nhỏ (${p.followersText} · hạng ${p.tier}), cần tập trung nội dung bán hàng chuẩn hook & chạy Ads shop.`);
    else weaknesses.push('Chưa có số liệu follower thật — cần xác minh từ TikTok hoặc cấp quyền Display API.');

    if (p.trendingVideos.length) strengths.push(`Có ${p.trendingVideos.length} video đạt ≥100K view nổi bật (${p.trendingVideos[0].title}).`);
    if (p.sharePct) strengths.push(`Đã có thỏa thuận phí Partner Share ${p.sharePct}%${p.feeEndDate ? ` (hạn ${p.feeEndDate})` : ''}.`);
    if (!p.genderSplit && !p.ageRange && !p.region) weaknesses.push('Chưa có dữ liệu nhân khẩu học (giới tính/độ tuổi/khu vực) — cần cấp quyền TikTok Creator hoặc ảnh TikTok Studio.');
    if (!p.niche) weaknesses.push('Chưa xác minh ngành hàng chính trên TikTok.');

    const fitAffiliate = (p.gmv && p.gmv >= 50000000)
      ? '✅ Rất phù hợp — Đã chứng minh khả năng chuyển đổi doanh số thật trên TikTok Shop.'
      : (p.sharePct || p.niche)
        ? '🟡 Phù hợp để Chạy thử (Pilot) — Có định hướng/ngành hàng rõ, nên test 2–3 mẫu có Link TAP hoa hồng >10% + Ads >3%.'
        : '⚪ Chưa đủ dữ liệu để kết luận — Cần xác minh ngành hàng & số liệu kênh trước khi gửi mẫu vật lý.';

    const revPotential = (p.gmv && p.gmv >= 200000000)
      ? '🚀 Tiềm năng Scale cao — Ưu tiên giữ chân, gia hạn Share %, đẩy combo sản phẩm có Ads >3% và tăng tần suất video phủ.'
      : (p.followerCount && p.followerCount >= 30000)
        ? '📈 Có tiềm năng tăng trưởng — Nên chọn đúng SP giá dễ mua thuộc ngành hàng thật của kênh, theo dõi ngưỡng ≥5 đơn để Scale.'
        : '⏳ Cần kiểm chứng thực tế qua giai đoạn Pilot 7 ngày (đo view, đơn, chuyển đổi) trước khi mở rộng.';

    const strategy = [];
    if (p.niche) strategy.push(`Bám sát đúng ngành hàng thật của kênh: "${p.niche}" — không ép gửi mẫu lệch tệp.`);
    else strategy.push('Bước 1: Xác minh ngành hàng & tệp video thực tế trên kênh TikTok trước khi chọn sản phẩm.');
    strategy.push('Ưu tiên 1 gắn Link TAP hoa hồng >10% + Ads >3% (chỉ dùng link TikTok Shop khi TAP không có).');
    if (!p.gmv) strategy.push('Yêu cầu KOC ủy quyền TikTok Creator / xuất báo cáo PART để theo dõi GMV & tỷ lệ chuyển đổi thật.');
    else strategy.push('Đẩy thêm 3–5 video cho nhóm SP đang ra đơn tốt, báo shop bật Ads hỗ trợ cắn đề xuất.');

    return {
      q1_niche: p.niche || 'Chưa có dữ liệu (cần xác minh từ kênh TikTok hoặc Partner Center)',
      q2_sw: { strengths, weaknesses },
      q3_audience: (p.targetAudience || p.genderSplit || p.ageRange || p.region)
        ? [p.targetAudience, p.genderSplit, p.ageRange, p.region].filter(Boolean).join(' · ')
        : 'Chưa có dữ liệu nhân khẩu học xác thực (cần cấp quyền TikTok Creator / TikTok Studio)',
      q4_products: matchedProds,
      q5_affiliateFit: fitAffiliate,
      q6_targetNiche: p.niche ? `Khai thác trực tiếp ngách "${p.niche}" kết hợp sản phẩm có Link TAP.` : 'Chưa đủ dữ liệu ngành hàng để đề xuất ngách cụ thể.',
      q7_revenuePotential: revPotential,
      q8_strategy: strategy
    };
  }

  async function runGeminiDeepAnalysis(p) {
    const apiKey = localStorage.getItem('phs_gemini_api_key_local') || '';
    if (!apiKey) {
      if (typeof window.showToast === 'function') {
        window.showToast('Chưa cấu hình Gemini API Key. Vào mục AI Nội dung Video để nhập Gemini Key miễn phí!', 'warning');
      }
      return;
    }
    state.aiLoading = true;
    state.aiGeminiFor = p.id;
    state.aiGeminiText = '';
    if (typeof window.renderApp === 'function') window.renderApp();

    const verifiedFacts = {
      name: p.name, handle: p.handle, bio: p.bio || null,
      followers: p.followersText || null, tier: p.tier || null,
      likes: p.heartCount, videoCount: p.videoCount, avgViews: p.avgViews,
      engagementRate: p.engagementRate, niche: p.niche || null,
      topVideos: p.topVideos.slice(0, 5),
      demographics: { gender: p.genderSplit || null, age: p.ageRange || null, region: p.region || null },
      commerce: { gmvVnd: p.gmv, liveGmvVnd: p.liveGmv, itemsSold: p.itemsSold, orders: p.orders, sharePct: p.sharePct || null }
    };
    const prompt = `Bạn là chuyên gia phân tích KOC TikTok Shop Affiliate tại Việt Nam.
QUY TẮC BẮT BUỘC: CHỈ dùng đúng các dữ liệu xác thực trong JSON dưới đây. Trường nào là null/rỗng PHẢI ghi rõ "Chưa có dữ liệu", TUYỆT ĐỐI KHÔNG bịa hoặc ước đoán thành số liệu thật.

Dữ liệu xác thực của KOC:
${JSON.stringify(verifiedFacts, null, 2)}

Hãy trả lời ngắn gọn, sắc bén đúng 8 mục sau bằng tiếng Việt:
1. KOC thuộc nhóm ngành hàng nào?
2. Điểm mạnh và điểm yếu của kênh?
3. Tệp khách hàng phù hợp?
4. Những sản phẩm nào có khả năng bán tốt?
5. Có phù hợp làm Affiliate không?
6. Nên khai thác ngành hàng nào?
7. Có tiềm năng phát triển doanh thu không?
8. Đề xuất chiến lược phát triển riêng cho KOC (hành động cụ thể 7–14 ngày tới).`;

    try {
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      });
      const data = await resp.json();
      const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!txt) throw new Error(data?.error?.message || 'Gemini không trả về nội dung.');
      state.aiGeminiText = txt;
    } catch (err) {
      state.aiGeminiText = 'Lỗi gọi Gemini AI: ' + err.message;
    } finally {
      state.aiLoading = false;
      if (typeof window.renderApp === 'function') window.renderApp();
    }
  }

  /* --------------------------------------------------------------------------
     9-CRITERIA FILTERING ENGINE (MỤC 5)
     -------------------------------------------------------------------------- */
  function filterDiscoveryProfiles(list) {
    const f = state.filters;
    const q = normVi(state.query);
    return list.filter(p => {
      if (q) {
        const hay = normVi(`${p.name} ${p.handle} ${p.channelId} ${p.niche} ${p.bio} ${p.region} ${p.targetAudience}`);
        if (!hay.includes(q)) return false;
      }
      if (f.niche && !normVi(p.niche).includes(normVi(f.niche))) return false;
      if (f.followers) {
        const fc = p.followerCount || 0;
        if (f.followers === 'nano' && !(fc > 0 && fc < 30000)) return false;
        if (f.followers === 'micro' && !(fc >= 30000 && fc < 100000)) return false;
        if (f.followers === 'mid' && !(fc >= 100000 && fc < 500000)) return false;
        if (f.followers === 'macro' && !(fc >= 500000)) return false;
        if (f.followers === 'unknown' && fc > 0) return false;
      }
      if (f.avgViews) {
        const av = p.avgViews || 0;
        if (av < Number(f.avgViews)) return false;
      }
      if (f.er) {
        if (p.engagementRate === null || p.engagementRate < Number(f.er)) return false;
      }
      if (f.gmv) {
        const g = p.gmv || 0;
        if (f.gmv === 'has' && g <= 0) return false;
        if (f.gmv === '50m' && g < 50000000) return false;
        if (f.gmv === '200m' && g < 200000000) return false;
        if (f.gmv === '1b' && g < 1000000000) return false;
      }
      if (f.gender && !normVi(p.genderSplit).includes(normVi(f.gender))) return false;
      if (f.age && !normVi(p.ageRange).includes(normVi(f.age))) return false;
      if (f.region && !normVi(p.region).includes(normVi(f.region))) return false;
      if (f.growth) {
        if (f.growth === 'up' && !(p.followerGrowthPct !== null && p.followerGrowthPct > 0)) return false;
        if (f.growth === 'tracked' && !(p.growthHistory && p.growthHistory.length >= 2)) return false;
        if (f.growth === 'none' && p.growthHistory && p.growthHistory.length >= 2) return false;
      }
      if (f.salesPower) {
        if (f.salesPower === 'high' && !(p.gmv && p.gmv >= 100000000)) return false;
        if (f.salesPower === 'active' && !(p.gmv && p.gmv > 0)) return false;
        if (f.salesPower === 'share' && !p.sharePct) return false;
        if (f.salesPower === 'none' && (p.gmv || p.sharePct)) return false;
      }
      return true;
    }).sort((a, b) => (Number(b.gmv || 0) - Number(a.gmv || 0)) || (Number(b.followerCount || 0) - Number(a.followerCount || 0)));
  }

  /* --------------------------------------------------------------------------
     UI RENDERING: MAIN DISCOVERY VIEW + 5-SECTION PREVIEW + ADD KOC MODAL
     -------------------------------------------------------------------------- */
  function renderProfilePreview(p) {
    const ai = buildHonestAnalysis(p);
    const kv = (label, valHtml) => `
      <div style="padding:8px 10px;border-radius:8px;background:var(--surface-2);border:1px solid var(--border)">
        <div style="font-size:11px;color:var(--text-3);margin-bottom:2px">${label}</div>
        <div style="font-size:13px;font-weight:700;color:var(--text);word-break:break-word">${valHtml}</div>
      </div>`;

    const avatarHtml = p.avatarUrl
      ? `<img src="${esc(p.avatarUrl)}" alt="${esc(p.name)}" style="width:68px;height:68px;border-radius:50%;object-fit:cover;border:2px solid var(--border);flex-shrink:0" onerror="this.style.display='none'">`
      : `<div style="width:68px;height:68px;border-radius:50%;background:#111827;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:24px;flex-shrink:0">${esc((p.name || 'K').charAt(0).toUpperCase())}</div>`;

    return `
      <div class="card" style="padding:18px;margin-bottom:16px;border:2px solid var(--primary)">
        <!-- Preview Header -->
        ${p.rawKoc && p.rawKoc._needsApiKey ? `
          <div style="padding:11px 13px;border-radius:10px;background:#fffbeb;border:1.5px solid #f59e0b;margin-bottom:14px;font-size:12.5px;color:#92400e;line-height:1.55;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <div>
              <b>⚡ Kênh ${esc(p.handle)} chưa có trong kho nội bộ — cần gắn 1 API Key miễn phí để lấy dữ liệu trực tiếp từ <code>tiktok.com</code>:</b><br>
              Chỉ mất 30 giây lấy key miễn phí tại <a href="https://www.searchapi.io/" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8;font-weight:700">searchapi.io (100 lượt miễn phí, không cần thẻ)</a> hoặc <a href="https://console.apify.com/" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8;font-weight:700">apify.com ($5 miễn phí/tháng)</a> rồi dán vào nút <b>⚙️ Gắn API Tìm TikTok Live</b>.
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn btn-xs btn-primary" onclick="window.PHS_KOC_DISCOVERY.openLiveApiModal()">⚙️ Gắn API Tìm TikTok Live</button>
              ${p.channelUrl ? `<a href="${esc(p.channelUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-xs">🌐 Mở kênh trên TikTok.com ↗</a>` : ''}
            </div>
          </div>` : ''}
        ${p.rawKoc && Array.isArray(p.rawKoc._lookupErrors) && p.rawKoc._lookupErrors.length ? `
          <div style="padding:9px 12px;border-radius:8px;background:#fef2f2;border:1px solid #fca5a5;margin-bottom:12px;font-size:12px;color:#991b1b">
            ⚠️ Lỗi gọi API trực tiếp: ${esc(p.rawKoc._lookupErrors.join(' · '))}
          </div>` : ''}
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid var(--border);margin-bottom:14px">
          <div style="display:flex;gap:14px;align-items:center;min-width:240px;flex:1">
            ${avatarHtml}
            <div style="min-width:0">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <h2 style="margin:0;font-size:19px;font-weight:800">${esc(p.name)}</h2>
                <span class="badge badge-primary">${esc(p.handle || 'Chưa có ID')}</span>
                ${p.tier ? `<span class="badge badge-neutral">${esc(p.tier)}</span>` : `<span class="badge badge-neutral" style="opacity:.7">Chưa rõ hạng</span>`}
                ${p.inSystem ? `<span class="badge badge-success">✓ Đã có trong hệ thống (${p.kocGroup === 'care' ? 'Đang chăm sóc' : 'NET'})</span>` : `<span class="badge badge-warning">Chưa lưu vào hệ thống</span>`}
              </div>
              <div style="font-size:12.5px;color:var(--text-2);margin-top:4px;line-height:1.45">
                ${p.bio ? esc(p.bio) : noData('Chưa có tiểu sử Bio từ TikTok')}
              </div>
              <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:6px;font-size:12px">
                ${p.channelUrl ? `<a href="${esc(p.channelUrl)}" target="_blank" rel="noopener noreferrer" style="font-weight:700">🔗 Mở kênh trên TikTok ↗</a>` : ''}
                <span style="color:var(--text-3)">Nguồn: <b>${esc(p.sourceLabel)}</b></span>
              </div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn btn-sm" style="background:#fff7ed;color:#c2410c;border-color:#fdba74;font-weight:700" onclick="window.PHS_KOC_DISCOVERY.openPartnerMergeModal('${esc(p.id)}')" title="Gộp thêm GMV, Doanh thu Live, Giới tính, Độ tuổi từ TikTok Shop Partner Center">
              🟠 Gộp dữ liệu Partner
            </button>
            <button type="button" class="btn btn-primary" onclick="window.PHS_KOC_DISCOVERY.openAddKocModal('${esc(p.id)}')">
              ${p.inSystem ? '🔄 Cập nhật định kỳ / Phân công' : '➕ THÊM KOC VÀO HỆ THỐNG'}
            </button>
            <button type="button" class="btn btn-sm" onclick="window.PHS_KOC_DISCOVERY.closePreview()">✕ Đóng xem trước</button>
          </div>
        </div>

        <!-- A. THÔNG TIN CƠ BẢN -->
        <div style="margin-bottom:14px">
          <div style="font-weight:800;font-size:13.5px;margin-bottom:8px;color:#111827">A. Thông tin cơ bản</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px">
            ${kv('Tên KOC', esc(p.name))}
            ${kv('TikTok ID', esc(p.handle) || noData())}
            ${kv('Link kênh', p.channelUrl ? `<a href="${esc(p.channelUrl)}" target="_blank" rel="noopener noreferrer">${esc(p.channelUrl)}</a>` : noData())}
            ${kv('Ngày tạo tài khoản', p.accountCreatedAt ? esc(p.accountCreatedAt) : noData('Cần TikTok Creator / Provider API'))}
          </div>
        </div>

        <!-- B. CHỈ SỐ KÊNH -->
        <div style="margin-bottom:14px">
          <div style="font-weight:800;font-size:13.5px;margin-bottom:8px;color:#111827">B. Chỉ số kênh (Chỉ hiển thị số liệu xác thực)</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px" class="num">
            ${kv('Tổng Follower', p.followerCount ? `${esc(p.followersText)} (${p.followerCount.toLocaleString('vi-VN')})` : noData('Cần xác minh TikTok / Display API'))}
            ${kv('Tổng lượt thích', p.heartCount ? fmtCompact(p.heartCount) : noData('Cần TikTok Display API'))}
            ${kv('Tổng số video', p.videoCount ? p.videoCount.toLocaleString('vi-VN') : noData('Cần TikTok Display API'))}
            ${kv('Lượt xem trung bình', p.avgViews ? fmtCompact(p.avgViews) : noData('Cần TikTok Studio / Creator API'))}
            ${kv('Lượt tương tác TB', p.avgEngagement ? fmtCompact(p.avgEngagement) : noData('Cần dữ liệu video thật'))}
            ${kv('Tỷ lệ tương tác (ER)', p.engagementRate !== null ? `${p.engagementRate}%` : noData('Cần TikTok Studio / Creator API'))}
            ${kv('Tăng trưởng Follower', p.followerGrowthPct !== null ? `<span style="color:${p.followerGrowthPct >= 0 ? 'var(--success)' : 'var(--danger)'}">${p.followerGrowthPct >= 0 ? '+' : ''}${p.followerGrowthPct}%</span> (${p.growthHistory.length} mốc)` : noData('Cần lưu tối thiểu 2 mốc cập nhật định kỳ'))}
            ${kv('Tần suất đăng video', p.postingFrequency ? esc(p.postingFrequency) : noData('Cần TikTok Creator API'))}
          </div>
        </div>

        <!-- C. PHÂN TÍCH NỘI DUNG -->
        <div style="margin-bottom:14px">
          <div style="font-weight:800;font-size:13.5px;margin-bottom:8px;color:#111827">C. Phân tích nội dung</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px">
            ${kv('Ngành hàng chính', p.niche ? esc(p.niche) : noData('Chưa xác minh ngành hàng trên TikTok'))}
            ${kv('Chủ đề thường đăng tải', p.topics ? esc(p.topics) : (p.niche ? esc(p.niche) : noData()))}
            ${kv('Phong cách làm nội dung', p.style ? esc(p.style) : noData('Bổ sung sau khi duyệt kênh'))}
            ${kv('Sản phẩm thường xuất hiện', p.recurringProducts ? esc(p.recurringProducts) : noData('Cần dữ liệu Showcase API'))}
            ${kv('Khả năng triển khai nội dung bán hàng', p.sellingAbility ? esc(p.sellingAbility) : noData('Cần kiểm chứng từ GMV / Pilot'))}
          </div>
          ${p.topVideos.length ? `
            <div style="margin-top:8px;padding:10px 12px;border-radius:8px;background:var(--surface-2);border:1px solid var(--border)">
              <div style="font-size:12px;font-weight:700;margin-bottom:6px">🎬 Video nổi bật / Video đang tăng trưởng (${p.topVideos.length}):</div>
              <div style="display:flex;flex-direction:column;gap:5px;font-size:12.5px">
                ${p.topVideos.slice(0, 5).map(v => `
                  <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                    <span>• ${v.url ? `<a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${esc(v.title || v.url)}</a>` : esc(v.title || 'Video TikTok')}</span>
                    ${v.views ? `<span class="badge badge-success num">${esc(typeof v.views === 'number' ? fmtCompact(v.views) + ' view' : v.views)}</span>` : ''}
                  </div>`).join('')}
              </div>
            </div>` : `<div style="margin-top:6px;font-size:12px;color:var(--text-3)">🎬 Video nổi bật / xu hướng: ${noData('Chưa có danh sách video từ TikTok Creator API')}</div>`}
        </div>

        <!-- D & E: TỆP KHÁCH HÀNG + THƯƠNG MẠI (2 CỘT) -->
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin-bottom:14px">
          <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface)">
            <div style="font-weight:800;font-size:13.5px;margin-bottom:4px">D. Phân tích tệp khách hàng (Nhân khẩu học)</div>
            <div style="font-size:11.5px;color:var(--text-3);margin-bottom:8px">Nguồn yêu cầu: TikTok Studio / Creator OAuth (không suy đoán khi thiếu)</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px">
              ${kv('Giới tính người xem', p.genderSplit ? esc(p.genderSplit) : noData())}
              ${kv('Độ tuổi', p.ageRange ? esc(p.ageRange) : noData())}
              ${kv('Khu vực địa lý', p.region ? esc(p.region) : noData())}
              ${kv('Sở thích', p.interests ? esc(p.interests) : noData())}
              ${kv('Hành vi tương tác', p.behavior ? esc(p.behavior) : noData())}
              ${kv('Nhóm KH tiềm năng', p.targetAudience ? esc(p.targetAudience) : noData())}
            </div>
          </div>

          <div style="padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface)">
            <div style="font-weight:800;font-size:13.5px;margin-bottom:4px">E. Phân tích thương mại (TikTok Shop Affiliate)</div>
            <div style="font-size:11.5px;color:var(--text-3);margin-bottom:8px">Nguồn yêu cầu: TikTok Shop Partner Center / Affiliate Order API</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px" class="num">
              ${kv('GMV', p.gmv ? `<span style="color:var(--success)">${fmtMoneyVnd(p.gmv)}</span>` : noData('Cần TikTok Shop Partner / CSV PART'))}
              ${kv('Số đơn hàng', p.orders ? p.orders.toLocaleString('vi-VN') : noData())}
              ${kv('Số SP đã bán', p.itemsSold ? p.itemsSold.toLocaleString('vi-VN') : noData())}
              ${kv('Doanh thu theo ngành', p.categoryRevenue ? esc(p.categoryRevenue) : noData())}
              ${kv('Sản phẩm bán chạy', p.topSellingProducts ? esc(p.topSellingProducts) : noData())}
              ${kv('Hiệu quả Affiliate', (p.sharePct || p.estCommission) ? `${p.sharePct ? `Share ${esc(p.sharePct)}%` : ''}${p.estCommission ? ` · HH ${fmtMoneyVnd(p.estCommission)}` : ''}` : noData())}
              ${kv('Tỷ lệ chuyển đổi', p.conversionRate !== null ? `${p.conversionRate}%` : noData())}
              ${kv('Doanh thu Livestream', p.liveGmv ? fmtMoneyVnd(p.liveGmv) : noData())}
            </div>
          </div>
        </div>

        <!-- MỤC 3: AI TỰ ĐỘNG PHÂN TÍCH KOC (8 CÂU HỎI CHIẾN LƯỢC) -->
        <div style="padding:14px;border-radius:12px;background:#f8fafc;border:1.5px solid #cbd5e1">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
            <div>
              <div style="font-weight:800;font-size:14.5px;color:#0f172a">🤖 AI Tự động phân tích KOC (8 tiêu chí · Chỉ dựa trên dữ liệu xác thực)</div>
              <div style="font-size:12px;color:#64748b">Không tự bịa số liệu — trường nào thiếu sẽ ghi rõ cần bổ sung quyền dữ liệu</div>
            </div>
            <button type="button" class="btn btn-sm btn-primary" ${state.aiLoading ? 'disabled' : ''} onclick="window.PHS_KOC_DISCOVERY.runGemini('${esc(p.id)}')">
              ${state.aiLoading ? '⏳ Gemini đang phân tích...' : '✨ Phân tích chuyên sâu bằng Gemini AI'}
            </button>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px;font-size:12.5px;line-height:1.5">
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>1. Nhóm ngành hàng:</b><br>${esc(ai.q1_niche)}
            </div>
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>2. Điểm mạnh &amp; Điểm yếu:</b><br>
              ${ai.q2_sw.strengths.map(s => `<div style="color:#065f46">+ ${esc(s)}</div>`).join('')}
              ${ai.q2_sw.weaknesses.map(w => `<div style="color:#b45309">– ${esc(w)}</div>`).join('')}
            </div>
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>3. Tệp khách hàng phù hợp:</b><br>${esc(ai.q3_audience)}
            </div>
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>4. Sản phẩm khả năng bán tốt (đối chiếu kho):</b><br>
              ${ai.q4_products.length
                ? ai.q4_products.map(pr => `<div>• <b>${esc(pr.name)}</b> ${pr.tapLink ? '<span class="badge badge-success" style="font-size:10px">TAP</span>' : ''}</div>`).join('')
                : '<span style="color:#64748b">Chưa có SP cùng ngành trong kho hoặc KOC chưa có ngành hàng xác minh.</span>'}
            </div>
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>5. Mức độ phù hợp làm Affiliate:</b><br>${esc(ai.q5_affiliateFit)}
            </div>
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>6. Ngành hàng nên khai thác:</b><br>${esc(ai.q6_targetNiche)}
            </div>
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>7. Tiềm năng phát triển doanh thu:</b><br>${esc(ai.q7_revenuePotential)}
            </div>
            <div style="background:#fff;padding:10px;border-radius:8px;border:1px solid #e2e8f0">
              <b>8. Chiến lược phát triển riêng:</b><br>
              ${ai.q8_strategy.map(s => `<div>→ ${esc(s)}</div>`).join('')}
            </div>
          </div>

          ${state.aiGeminiFor === p.id && state.aiGeminiText ? `
            <div style="margin-top:10px;padding:12px;border-radius:8px;background:#fff;border:1.5px solid #2563eb;white-space:pre-wrap;font-size:12.5px;line-height:1.6">
              <div style="font-weight:800;color:#1d4ed8;margin-bottom:6px">✨ Báo cáo chiến lược chuyên sâu từ Gemini AI:</div>${esc(state.aiGeminiText)}
            </div>` : ''}
        </div>
      </div>`;
  }

  function renderDiscoveryView() {
    const all = getAllDiscoveryProfiles();
    const filtered = filterDiscoveryProfiles(all);
    const niches = Array.from(new Set(all.map(p => p.niche).filter(Boolean))).sort();
    const regions = Array.from(new Set(all.map(p => p.region).filter(Boolean))).sort();

    let previewProfile = null;
    if (state.previewId) {
      if (state.liveCandidate && state.liveCandidate.id === state.previewId) previewProfile = state.liveCandidate;
      else previewProfile = all.find(p => p.id === state.previewId) || null;
    }

    const f = state.filters;
    const activeFilterCount = Object.values(f).filter(Boolean).length;

    return `
      <!-- THANH TÌM KIẾM KOC TRỰC TIẾP KIỂU TIKTOK (MỤC 1) -->
      <div class="card" style="padding:16px;margin-bottom:14px;background:linear-gradient(135deg,#111827 0%,#1f2937 100%);color:#fff;border:none">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
          <div>
            <div style="font-size:17px;font-weight:800">🔍 Tìm kiếm &amp; Khám phá KOC Trực tiếp (Kết hợp TikTok.com + Partner Center)</div>
            <div style="font-size:12.5px;color:#d1d5db">Kết hợp <b>TikTok.com</b> (Avatar, Bio, Follower, Video) + <b>Partner Center</b> (GMV, Live, SP bán, Nhân khẩu học, Share %) → AI phân tích 8 tiêu chí → <b>+ THÊM KOC</b></div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn btn-xs" style="background:#10b981;color:#fff;border-color:#10b981;font-weight:700" onclick="window.PHS_KOC_DISCOVERY.openLiveApiModal()">
              ⚙️ Gắn API TikTok Live${(getLiveApiCfg().searchApiKey || getLiveApiCfg().apifyToken || getLiveApiCfg().providerApiKey) ? ' ✓' : ''}
            </button>
            <a href="https://partner.tiktokshop.com/affiliate-cmp/creator-marketplace" target="_blank" rel="noopener noreferrer" class="btn btn-xs" style="background:#ea580c;color:#fff;border-color:#ea580c;font-weight:700">
              🟠 Tìm KOC trên Partner ↗
            </a>
            <button type="button" class="btn btn-xs" style="background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.25)" onclick="window.PHS_KOC_DISCOVERY.toggleBatchMode()">
              ${state.batchMode ? '✕ Đóng tìm nhiều ID' : '📋 Tìm nhiều KOC liên tiếp'}
            </button>
            <button type="button" class="btn btn-xs" style="background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.25)" onclick="window.PHS_KOC_DISCOVERY.toggleApiGuide()">
              🔌 Nguồn dữ liệu &amp; API
            </button>
          </div>
        </div>

        <form onsubmit="window.PHS_KOC_DISCOVERY.submitSearch(event)" style="display:flex;gap:8px;flex-wrap:wrap">
          <input id="kocDiscoverySearchInput" class="form-control" style="flex:1;min-width:240px;background:#fff;color:#111827;font-size:14px;padding:10px 13px;border-radius:10px"
            value="${esc(state.query)}"
            placeholder="Nhập TikTok ID (@tuyetbuiuytin, @hanhjube...), tên KOC hoặc ngành hàng..."
            oninput="window.PHS_KOC_DISCOVERY.onQueryInput(this.value)">
          <button type="submit" class="btn btn-primary" style="background:#dc2626;border-color:#dc2626;padding:10px 18px;font-weight:800" ${state.loading ? 'disabled' : ''}>
            ${state.loading ? '⏳ Đang tra cứu...' : '🔍 Tìm & Xem hồ sơ'}
          </button>
          ${state.query ? `<a href="${esc(parseHandle(state.query) ? 'https://www.tiktok.com/' + parseHandle(state.query) : 'https://www.tiktok.com/search/user?q=' + encodeURIComponent(state.query))}" target="_blank" rel="noopener noreferrer" class="btn" style="background:#2563eb;color:#fff;border-color:#2563eb;font-weight:700">🌐 Mở trên TikTok.com ↗</a>` : ''}
          ${state.query ? `<button type="button" class="btn" style="background:#374151;color:#fff;border-color:#4b5563" onclick="window.PHS_KOC_DISCOVERY.clearSearch()">Xóa</button>` : ''}
        </form>

        ${state.recent.length ? `
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:10px">
            <span style="font-size:11.5px;color:#9ca3af">🕒 Tìm gần đây:</span>
            ${state.recent.map(r => `<button type="button" class="btn btn-xs" style="background:rgba(255,255,255,.1);color:#f3f4f6;border-color:rgba(255,255,255,.18)" onclick="window.PHS_KOC_DISCOVERY.quickSearch('${esc(r)}')">${esc(r)}</button>`).join('')}
          </div>` : ''}

        ${state.batchMode ? `
          <div style="margin-top:12px;padding:12px;border-radius:10px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18)">
            <div style="font-size:12.5px;font-weight:700;margin-bottom:6px">📋 Tra cứu nhiều ID TikTok liên tiếp (mỗi dòng 1 <code>@username</code> hoặc link kênh):</div>
            <textarea id="kocBatchLookupArea" class="form-control" rows="3" style="background:#fff;color:#111827;margin-bottom:8px" placeholder="@tuyetbuiuytin&#10;@hanhjube&#10;@tiepthanthien22">${esc(state.batchText)}</textarea>
            <button type="button" class="btn btn-sm btn-success" onclick="window.PHS_KOC_DISCOVERY.runBatchLookup()">⚡ Tra cứu hàng loạt &amp; Mở xem trước</button>
          </div>` : ''}
      </div>

      ${state.showApiGuide ? `
        <div class="card" style="padding:14px;margin-bottom:14px;background:#eff6ff;border:1.5px solid #93c5fd;font-size:12.5px;line-height:1.6">
          <div style="font-weight:800;font-size:13.5px;color:#1e3a8a;margin-bottom:6px">🔌 Trạng thái 4 tầng kết nối dữ liệu hợp pháp (Tuyệt đối không giả lập)</div>
          <div>1. <b>Kho Supabase đã xác minh:</b> <span class="badge badge-success">Đang hoạt động</span> — ${all.length} hồ sơ KOC &amp; Partner Share % (bao gồm 33 Care KOC đã xác minh số liệu TikTok thật).</div>
          <div>2. <b>TikTok Display API v2</b> (<code>open.tiktokapis.com/v2/user/info/</code>): Lấy tự động Follower, Likes, Video, Bio khi KOC ủy quyền OAuth (<code>user.info.stats</code>).</div>
          <div>3. <b>TikTok Shop Affiliate Partner / Creator API</b> (<code>open-api.tiktokglobalshop.com</code>): Lấy tự động GMV, đơn hàng, sản phẩm bán chạy &amp; nhân khẩu học khi được TikTok Shop Partner duyệt App Key.</div>
          <div>4. <b>Edge Function <code>koc-live-lookup</code> + API Dữ liệu Creator Hợp pháp</b> (VD: EnsembleData / RapidAPI / EchoTik / Kalodata): Khi Admin gắn Secret <code>TIKTOK_PROVIDER_ENDPOINT</code> &amp; <code>TIKTOK_PROVIDER_API_KEY</code> trên Supabase, nhập bất kỳ <code>@username</code> mới nào cũng trả hồ sơ TikTok trực tiếp trong 1 giây!</div>
        </div>` : ''}

      <!-- XEM TRƯỚC HỒ SƠ CHI TIẾT 5 PHẦN A–E + AI PHÂN TÍCH 8 CÂU HỎI -->
      ${previewProfile ? renderProfilePreview(previewProfile) : ''}

      <!-- BỘ LỌC TÌM KIẾM KOC 9 TIÊU CHÍ (MỤC 5) -->
      <div class="card" style="padding:12px 14px;margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:${state.showFilters ? '10px' : '0'}">
          <div style="font-weight:800;font-size:13.5px">🎛️ Bộ lọc khám phá KOC (9 tiêu chí) ${activeFilterCount ? `<span class="badge badge-primary">${activeFilterCount} đang lọc</span>` : ''}</div>
          <div style="display:flex;gap:6px">
            ${activeFilterCount ? `<button type="button" class="btn btn-xs btn-danger" onclick="window.PHS_KOC_DISCOVERY.resetFilters()">Đặt lại bộ lọc</button>` : ''}
            <button type="button" class="btn btn-xs" onclick="window.PHS_KOC_DISCOVERY.toggleFilters()">${state.showFilters ? 'Thu gọn' : 'Mở bộ lọc'}</button>
          </div>
        </div>
        ${state.showFilters ? `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:8px">
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('niche',this.value)">
              <option value="">1. Mọi ngành hàng (${niches.length})</option>
              ${niches.map(n => `<option value="${esc(n)}" ${f.niche === n ? 'selected' : ''}>${esc(n.slice(0, 42))}</option>`).join('')}
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('followers',this.value)">
              <option value="">2. Mọi mức Follower</option>
              <option value="macro" ${f.followers === 'macro' ? 'selected' : ''}>Macro (&gt; 500K)</option>
              <option value="mid" ${f.followers === 'mid' ? 'selected' : ''}>Mid (100K – 500K)</option>
              <option value="micro" ${f.followers === 'micro' ? 'selected' : ''}>Micro (30K – 100K)</option>
              <option value="nano" ${f.followers === 'nano' ? 'selected' : ''}>Nano (&lt; 30K)</option>
              <option value="unknown" ${f.followers === 'unknown' ? 'selected' : ''}>Chưa có dữ liệu follower</option>
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('avgViews',this.value)">
              <option value="">3. Mọi Lượt xem TB</option>
              <option value="5000" ${f.avgViews === '5000' ? 'selected' : ''}>&ge; 5.000 view TB</option>
              <option value="20000" ${f.avgViews === '20000' ? 'selected' : ''}>&ge; 20.000 view TB</option>
              <option value="100000" ${f.avgViews === '100000' ? 'selected' : ''}>&ge; 100.000 view TB</option>
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('er',this.value)">
              <option value="">4. Mọi Tỷ lệ tương tác (ER)</option>
              <option value="2" ${f.er === '2' ? 'selected' : ''}>ER &ge; 2%</option>
              <option value="5" ${f.er === '5' ? 'selected' : ''}>ER &ge; 5%</option>
              <option value="10" ${f.er === '10' ? 'selected' : ''}>ER &ge; 10%</option>
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('gmv',this.value)">
              <option value="">5. Mọi mức GMV</option>
              <option value="has" ${f.gmv === 'has' ? 'selected' : ''}>Đã có GMV xác thực</option>
              <option value="50m" ${f.gmv === '50m' ? 'selected' : ''}>GMV &ge; 50 triệu</option>
              <option value="200m" ${f.gmv === '200m' ? 'selected' : ''}>GMV &ge; 200 triệu</option>
              <option value="1b" ${f.gmv === '1b' ? 'selected' : ''}>GMV &ge; 1 tỷ</option>
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('gender',this.value)">
              <option value="">6a. Giới tính người xem</option>
              <option value="nu" ${f.gender === 'nu' ? 'selected' : ''}>Tệp Nữ</option>
              <option value="nam" ${f.gender === 'nam' ? 'selected' : ''}>Tệp Nam</option>
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('age',this.value)">
              <option value="">6b. Độ tuổi người xem</option>
              <option value="18" ${f.age === '18' ? 'selected' : ''}>18 – 24 tuổi</option>
              <option value="25" ${f.age === '25' ? 'selected' : ''}>25 – 34 tuổi</option>
              <option value="35" ${f.age === '35' ? 'selected' : ''}>35+ tuổi</option>
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('region',this.value)">
              <option value="">7. Mọi Khu vực (${regions.length})</option>
              ${regions.map(r => `<option value="${esc(r)}" ${f.region === r ? 'selected' : ''}>${esc(r.slice(0, 35))}</option>`).join('')}
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('growth',this.value)">
              <option value="">8. Mức độ tăng trưởng</option>
              <option value="up" ${f.growth === 'up' ? 'selected' : ''}>📈 Đang tăng trưởng follower</option>
              <option value="tracked" ${f.growth === 'tracked' ? 'selected' : ''}>Đã có lịch sử ≥ 2 mốc</option>
              <option value="none" ${f.growth === 'none' ? 'selected' : ''}>Chưa đủ mốc lịch sử</option>
            </select>
            <select class="filter-select" onchange="window.PHS_KOC_DISCOVERY.setFilter('salesPower',this.value)">
              <option value="">9. Khả năng bán hàng</option>
              <option value="high" ${f.salesPower === 'high' ? 'selected' : ''}>🔥 Bán rất tốt (GMV ≥ 100tr)</option>
              <option value="active" ${f.salesPower === 'active' ? 'selected' : ''}>✓ Đã có doanh số GMV</option>
              <option value="share" ${f.salesPower === 'share' ? 'selected' : ''}>🤝 Có Share % Partner</option>
              <option value="none" ${f.salesPower === 'none' ? 'selected' : ''}>Chưa có dữ liệu thương mại</option>
            </select>
          </div>` : ''}
      </div>

      <!-- DANH SÁCH KẾT QUẢ KHÁM PHÁ KOC -->
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <div style="font-size:13px;color:var(--text-2)">Tìm thấy <b>${filtered.length}</b> tài khoản KOC ${state.query ? `khớp "<b>${esc(state.query)}</b>"` : ''}</div>
        ${state.query && filtered.length === 0 ? `<button type="button" class="btn btn-sm btn-primary" onclick="window.PHS_KOC_DISCOVERY.submitSearch()">🔍 Tra cứu trực tiếp ID "${esc(state.query)}"</button>` : ''}
      </div>

      <div class="grid-cards">
        ${filtered.slice(0, 48).map(p => `
          <div class="koc-card" style="${state.previewId === p.id ? 'border-color:var(--primary);box-shadow:0 0 0 2px rgba(220,38,38,.18)' : ''}">
            <div class="koc-card-head">
              <div class="koc-identity" onclick="window.PHS_KOC_DISCOVERY.selectPreview('${esc(p.id)}')" style="cursor:pointer">
                ${p.avatarUrl
                  ? `<img src="${esc(p.avatarUrl)}" alt="${esc(p.name)}" class="avatar" onerror="this.style.display='none'">`
                  : `<div class="avatar">${esc((p.name || 'K').charAt(0).toUpperCase())}</div>`}
                <div style="min-width:0">
                  <div class="cell-primary" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</div>
                  <div class="cell-sub">${esc(p.handle || '—')} ${p.followersText ? '· <b>' + esc(p.followersText) + '</b>' : '· Chưa có follower'}</div>
                </div>
              </div>
              ${p.inSystem
                ? `<span class="badge ${p.kocGroup === 'care' ? 'badge-success' : 'badge-neutral'}">${p.kocGroup === 'care' ? '🌟 Chăm sóc' : '🌐 NET'}</span>`
                : `<span class="badge badge-warning">Mới</span>`}
            </div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;font-size:11.5px">
              ${p.tier ? `<span class="tag">${esc(p.tier)}</span>` : '<span class="tag" style="opacity:.6">Chưa rõ hạng</span>'}
              ${p.niche ? `<span class="tag">${esc(p.niche.slice(0, 44))}</span>` : '<span class="tag" style="opacity:.6">Chưa có ngành</span>'}
              ${p.sharePct ? `<span class="badge badge-primary" style="font-size:10.5px">Share ${esc(p.sharePct)}%</span>` : ''}
            </div>
            <div class="koc-stats-mini num">
              <div><span class="v">${p.followersText || '—'}</span><span class="k">Followers</span></div>
              <div><span class="v">${p.heartCount ? fmtCompact(p.heartCount) : '—'}</span><span class="k">Lượt thích</span></div>
              <div><span class="v" style="color:var(--success)">${p.gmv ? fmtMoneyVnd(p.gmv).replace(' đ', '') : '—'}</span><span class="k">GMV</span></div>
              <div><span class="v">${p.itemsSold ? fmtCompact(p.itemsSold) : '—'}</span><span class="k">SP bán</span></div>
            </div>
            <div style="display:flex;gap:6px;margin-top:auto;padding-top:6px;border-top:1px solid var(--border)">
              <button type="button" class="btn btn-sm" style="flex:1" onclick="window.PHS_KOC_DISCOVERY.selectPreview('${esc(p.id)}')">👁️ Xem trước A–E &amp; AI</button>
              <button type="button" class="btn btn-sm btn-primary" onclick="window.PHS_KOC_DISCOVERY.openAddKocModal('${esc(p.id)}')">${p.inSystem ? '🔄 Cập nhật' : '+ THÊM KOC'}</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  /* --------------------------------------------------------------------------
     MỤC 4: ADD KOC TO SYSTEM + ASSIGN STAFF + PERIODIC GROWTH SNAPSHOT
     -------------------------------------------------------------------------- */
  function findProfileById(id) {
    if (state.liveCandidate && state.liveCandidate.id === id) return state.liveCandidate;
    return getAllDiscoveryProfiles().find(p => p.id === id) || null;
  }

  function openAddKocModal(profileId) {
    const p = findProfileById(profileId);
    if (!p || typeof window.openModal !== 'function') return;
    const staffList = (window.db && Array.isArray(window.db.staff)) ? window.db.staff : [];
    const sess = (() => { try { return JSON.parse(localStorage.getItem('phs_koc_session_v1') || 'null'); } catch (_) { return null; } })();
    const defaultStaff = p.staffId || (sess && (sess.staffId || sess.id)) || '';

    const body = `
      <div style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:12px">
        ${p.avatarUrl ? `<img src="${esc(p.avatarUrl)}" style="width:44px;height:44px;border-radius:50%;object-fit:cover">` : ''}
        <div>
          <div style="font-weight:800">${esc(p.name)} <span style="font-weight:500;color:var(--text-3)">${esc(p.handle)}</span></div>
          <div style="font-size:12px;color:var(--text-3)">Nguồn: ${esc(p.sourceLabel)} · ${p.inSystem ? 'Đã có trong hệ thống — sẽ lưu thêm mốc lịch sử tăng trưởng hôm nay' : 'Tạo hồ sơ mới & lưu mốc lịch sử đầu tiên'}</div>
        </div>
      </div>
      <form id="discoveryAddKocForm" class="form-grid" onsubmit="window.PHS_KOC_DISCOVERY.submitAddKoc(event, '${esc(p.id)}')">
        <div class="form-group">
          <label class="form-label">Nhóm quản lý <span class="req">*</span></label>
          <select class="form-control" name="kocGroup">
            <option value="care" ${p.kocGroup !== 'net' ? 'selected' : ''}>🌟 KOC đang chăm sóc (Theo dõi GMV &amp; Mẫu)</option>
            <option value="net" ${p.kocGroup === 'net' ? 'selected' : ''}>🌐 KOC trong NET</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Phân công nhân sự phụ trách</label>
          <select class="form-control" name="staffId">
            <option value="">— Chưa phân công —</option>
            ${staffList.map(st => `<option value="${esc(st.id)}" ${st.id === defaultStaff ? 'selected' : ''}>${esc(st.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Giai đoạn triển khai</label>
          <select class="form-control" name="pilotStage">
            <option value="pilot">🧪 Chạy thử (Pilot)</option>
            <option value="scaling" ${p.gmv && p.gmv >= 100000000 ? 'selected' : ''}>🚀 Đang Scale</option>
            <option value="waiting">Chờ triển khai</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Số follower thực tế (ghi nhận mốc hôm nay)</label>
          <input class="form-control" name="followers" value="${esc(p.followersText)}" placeholder="VD: 66.4K (để trống nếu chưa có)">
        </div>
        <div class="form-group full">
          <label class="form-label">Ngành hàng thực tế trên TikTok</label>
          <input class="form-control" name="niche" value="${esc(p.niche)}" placeholder="Chỉ nhập ngành hàng thật trên kênh TikTok (không tự đoán)">
        </div>
        <div class="form-group">
          <label class="form-label">GMV thực tế PART (VNĐ — nếu có)</label>
          <input type="number" min="0" class="form-control num" name="gmv" value="${p.gmv || ''}" placeholder="Để trống nếu chưa có">
        </div>
        <div class="form-group">
          <label class="form-label">Tỷ lệ tương tác ER % (nếu có)</label>
          <input type="number" step="0.1" min="0" class="form-control num" name="er" value="${p.engagementRate !== null ? p.engagementRate : ''}" placeholder="VD: 4.5">
        </div>
      </form>`;
    const foot = `
      <button type="button" class="btn" onclick="closeModal()">Hủy</button>
      <button type="submit" form="discoveryAddKocForm" class="btn btn-primary">💾 ${p.inSystem ? 'Lưu cập nhật & Chụp mốc tăng trưởng' : 'THÊM KOC VÀO HỆ THỐNG'}</button>`;
    window.openModal(p.inSystem ? `🔄 Cập nhật định kỳ — ${p.name}` : `➕ THÊM KOC — ${p.name}`, body, foot, true);
  }

  function submitAddKoc(e, profileId) {
    e.preventDefault();
    const p = findProfileById(profileId);
    if (!p || !window.db) return;
    const f = e.target;
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    const folStr = f.followers.value.trim();
    const fCount = parseFollowersCount(folStr || p.followerCount);
    const gmvVal = f.gmv.value !== '' ? Math.max(0, Number(f.gmv.value) || 0) : (p.gmv || 0);
    const erVal = f.er.value !== '' ? Number(f.er.value) : p.engagementRate;
    const nicheVal = f.niche.value.trim();
    const kocGroup = f.kocGroup.value === 'net' ? 'net' : 'care';
    const staffId = f.staffId.value || '';
    const sess = (() => { try { return JSON.parse(localStorage.getItem('phs_koc_session_v1') || 'null'); } catch (_) { return null; } })();

    const snapshot = {
      date: today,
      followers: fCount || 0,
      followersText: folStr || fmtCompact(fCount) || '',
      likes: p.heartCount || 0,
      videos: p.videoCount || 0,
      gmv: gmvVal
    };

    const existing = (window.db.kocs || []).find(k =>
      k.id === p.id || (p.handle && normVi(k.handle) === normVi(p.handle))
    );

    if (existing) {
      const hist = Array.isArray(existing.growthHistory) ? existing.growthHistory.slice() : [];
      hist.push(snapshot);
      Object.assign(existing, {
        kocGroup,
        staffId: staffId || existing.staffId || '',
        ownerId: (sess && sess.provider === 'supabase' && staffId === sess.id) ? sess.id : (existing.ownerId || (sess && sess.id) || ''),
        teamId: existing.teamId || (sess && sess.teamId) || '',
        pilotStage: f.pilotStage.value || existing.pilotStage || 'pilot',
        followers: folStr || existing.followers || '',
        followerCount: fCount || existing.followerCount || 0,
        tier: tierFromCount(fCount || existing.followerCount) || existing.tier || '',
        niche: nicheVal || existing.niche || '',
        partCompass: Object.assign({}, existing.partCompass || {}, { gmv: gmvVal || (existing.partCompass && existing.partCompass.gmv) || 0, updatedAt: now }),
        growth: Object.assign({}, existing.growth || {}, { prevGmv: gmvVal, gmv: gmvVal, avgEngagementRate: erVal }),
        growthHistory: hist.slice(-36),
        lastSyncedAt: now,
        updatedAt: now
      });
      state.previewId = existing.id;
      if (typeof window.showToast === 'function') window.showToast(`✅ Đã cập nhật & lưu mốc tăng trưởng hôm nay cho ${existing.name}!`, 'success');
    } else {
      const newId = 'koc_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      const newKoc = {
        id: newId,
        name: p.name,
        handle: p.handle,
        platform: 'TikTok',
        channelUrl: p.channelUrl,
        avatarUrl: p.avatarUrl,
        bio: p.bio,
        kocGroup,
        staffId,
        ownerId: (sess && sess.provider === 'supabase') ? (staffId || sess.id) : '',
        teamId: (sess && sess.teamId) || '',
        status: 'active',
        pilotStage: f.pilotStage.value || 'pilot',
        followers: folStr || p.followersText || '',
        followerCount: fCount || 0,
        heartCount: p.heartCount || 0,
        videoCount: p.videoCount || 0,
        tier: tierFromCount(fCount),
        niche: nicheVal,
        rating: 4,
        sharePct: p.sharePct || '',
        feeEndDate: p.feeEndDate || '',
        tags: '',
        note: '',
        persona: {},
        partCompass: { gmv: gmvVal, liveGmv: p.liveGmv || 0, itemsSold: p.itemsSold || 0, updatedAt: now },
        growth: { prevGmv: gmvVal, gmv: gmvVal, avgEngagementRate: erVal },
        topVideos: p.topVideos || [],
        growthHistory: [snapshot],
        syncSource: p.sourceLabel,
        lastSyncedAt: now,
        createdAt: now,
        updatedAt: now
      };
      window.db.kocs.unshift(newKoc);
      state.liveCandidate = null;
      state.previewId = newId;
      if (typeof window.showToast === 'function') window.showToast(`✅ Đã THÊM KOC ${newKoc.name} vào hệ thống & đồng bộ lên Supabase!`, 'success');
    }

    if (typeof window.saveDB === 'function') window.saveDB();
    if (typeof window.closeModal === 'function') window.closeModal();
    if (typeof window.renderApp === 'function') window.renderApp();
  }

  /* --------------------------------------------------------------------------
     PUBLIC CONTROLLER API
     -------------------------------------------------------------------------- */
  window.PHS_KOC_DISCOVERY = {
    renderView: renderDiscoveryView,
    onQueryInput: (val) => {
      state.query = val || '';
      if (typeof window.renderApp === 'function') window.renderApp();
      const el = document.getElementById('kocDiscoverySearchInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    },
    submitSearch: async (e) => {
      if (e) e.preventDefault();
      const inp = document.getElementById('kocDiscoverySearchInput');
      const q = (inp ? inp.value : state.query).trim();
      state.query = q;
      if (!q) return;
      pushRecent(q);
      state.loading = true;
      state.aiGeminiText = '';
      if (typeof window.renderApp === 'function') window.renderApp();
      try {
        const prof = await lookupSingleKoc(q);
        if (prof) {
          if (!prof.inSystem) state.liveCandidate = prof;
          state.previewId = prof.id;
        }
      } finally {
        state.loading = false;
        if (typeof window.renderApp === 'function') window.renderApp();
      }
    },
    quickSearch: (q) => {
      state.query = q;
      window.PHS_KOC_DISCOVERY.submitSearch();
    },
    clearSearch: () => {
      state.query = '';
      state.liveCandidate = null;
      state.previewId = '';
      if (typeof window.renderApp === 'function') window.renderApp();
    },
    selectPreview: (id) => {
      state.previewId = id;
      state.aiGeminiText = '';
      if (typeof window.renderApp === 'function') window.renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    closePreview: () => {
      state.previewId = '';
      if (typeof window.renderApp === 'function') window.renderApp();
    },
    toggleFilters: () => { state.showFilters = !state.showFilters; if (typeof window.renderApp === 'function') window.renderApp(); },
    toggleBatchMode: () => { state.batchMode = !state.batchMode; if (typeof window.renderApp === 'function') window.renderApp(); },
    toggleApiGuide: () => { state.showApiGuide = !state.showApiGuide; if (typeof window.renderApp === 'function') window.renderApp(); },
    setFilter: (k, v) => { state.filters[k] = v; if (typeof window.renderApp === 'function') window.renderApp(); },
    resetFilters: () => {
      Object.keys(state.filters).forEach(k => { state.filters[k] = ''; });
      if (typeof window.renderApp === 'function') window.renderApp();
    },
    runBatchLookup: async () => {
      const ta = document.getElementById('kocBatchLookupArea');
      const raw = (ta ? ta.value : state.batchText).trim();
      state.batchText = raw;
      const items = raw.split(/[\r\n,;]+/).map(s => s.trim()).filter(Boolean).slice(0, 20);
      if (!items.length) return;
      state.loading = true;
      if (typeof window.renderApp === 'function') window.renderApp();
      let firstProf = null;
      for (const it of items) {
        pushRecent(it);
        const prof = await lookupSingleKoc(it);
        if (prof && !firstProf) firstProf = prof;
      }
      state.loading = false;
      state.batchMode = false;
      if (firstProf) {
        if (!firstProf.inSystem) state.liveCandidate = firstProf;
        state.previewId = firstProf.id;
      }
      if (typeof window.showToast === 'function') window.showToast(`Đã tra cứu liên tiếp ${items.length} ID KOC — bấm các thẻ "🕒 Tìm gần đây" để chuyển nhanh từng hồ sơ!`, 'success');
      if (typeof window.renderApp === 'function') window.renderApp();
    },
    runGemini: (id) => {
      const p = findProfileById(id);
      if (p) runGeminiDeepAnalysis(p);
    },
    openAddKocModal,
    submitAddKoc,
    openPartnerMergeModal: (profileId) => {
      const p = findProfileById(profileId);
      if (!p || typeof window.openModal !== 'function') return;
      const body = `
        <div style="padding:10px 12px;border-radius:10px;background:#fff7ed;border:1px solid #fdba74;font-size:12.5px;color:#9a3412;line-height:1.55;margin-bottom:12px">
          <b>🟠 Kết hợp dữ liệu từ TikTok Shop Partner Center cho ${esc(p.name)} (${esc(p.handle)}):</b><br>
          1. Mở <a href="https://partner.tiktokshop.com/affiliate-cmp/creator-marketplace" target="_blank" rel="noopener noreferrer" style="font-weight:700;color:#c2410c">Partner Center → Tìm nhà sáng tạo ↗</a> (hoặc La bàn dữ liệu PART), tìm <code>${esc(p.handle)}</code>.<br>
          2. Bôi đen copy thông tin từ trang Partner dán vào ô bên dưới (hoặc nhập nhanh các chỉ số thật) → App tự gộp <b>TikTok.com + Partner Center</b> đủ 5 phần A–E!
        </div>
        <form id="partnerMergeSingleForm" class="form-grid" onsubmit="window.PHS_KOC_DISCOVERY.submitPartnerMerge(event, '${esc(p.id)}')">
          <div class="form-group full">
            <label class="form-label">Dán nhanh thông tin copy từ Partner Center (tự bóc GMV, Live, SP bán, Giới tính, Độ tuổi, ER%)</label>
            <textarea class="form-control" name="pastePartner" rows="4" placeholder="Dán nguyên đoạn copy từ trang chi tiết KOC trên partner.tiktokshop.com..."></textarea>
          </div>
          <div class="form-group">
            <label class="form-label">GMV Partner (VNĐ)</label>
            <input type="number" min="0" class="form-control num" name="gmv" value="${p.gmv || ''}" placeholder="VD: 150000000">
          </div>
          <div class="form-group">
            <label class="form-label">Doanh thu Livestream (VNĐ)</label>
            <input type="number" min="0" class="form-control num" name="liveGmv" value="${p.liveGmv || ''}" placeholder="VD: 80000000">
          </div>
          <div class="form-group">
            <label class="form-label">Số SP đã bán</label>
            <input type="number" min="0" class="form-control num" name="itemsSold" value="${p.itemsSold || ''}" placeholder="VD: 1200">
          </div>
          <div class="form-group">
            <label class="form-label">Lượt xem TB video</label>
            <input type="number" min="0" class="form-control num" name="avgViews" value="${p.avgViews || ''}" placeholder="VD: 15000">
          </div>
          <div class="form-group">
            <label class="form-label">Giới tính người xem (Partner)</label>
            <input class="form-control" name="genderSplit" value="${esc(p.genderSplit)}" placeholder="VD: Nữ 82% · Nam 18%">
          </div>
          <div class="form-group">
            <label class="form-label">Độ tuổi người xem (Partner)</label>
            <input class="form-control" name="ageRange" value="${esc(p.ageRange)}" placeholder="VD: 25–34 tuổi (58%)">
          </div>
          <div class="form-group">
            <label class="form-label">Khu vực chính</label>
            <input class="form-control" name="region" value="${esc(p.region)}" placeholder="VD: TP.HCM, Hà Nội">
          </div>
          <div class="form-group">
            <label class="form-label">Ngành hàng chính (Partner)</label>
            <input class="form-control" name="niche" value="${esc(p.niche)}" placeholder="VD: Thời trang nữ, Mỹ phẩm...">
          </div>
        </form>`;
      const foot = `
        <button type="button" class="btn" onclick="closeModal()">Đóng</button>
        <button type="submit" form="partnerMergeSingleForm" class="btn btn-primary">🔀 Gộp TikTok + Partner Center</button>`;
      window.openModal(`🟠 Gộp dữ liệu Partner Center — ${p.name}`, body, foot, true);
    },
    submitPartnerMerge: (e, profileId) => {
      e.preventDefault();
      const p = findProfileById(profileId);
      if (!p) return;
      const f = e.target;
      const txt = String(f.pastePartner.value || '');

      const parseNumTxt = (re) => {
        const m = txt.match(re);
        if (!m || !m[1]) return 0;
        const s = m[1].replace(/[₫đ,\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '');
        const mm = s.match(/([\d.]+)\s*(b|t|ty|m|tr|k)?/i);
        if (!mm) return 0;
        let n = parseFloat(mm[1]) || 0;
        const u = (mm[2] || '').toLowerCase();
        if (u === 'b' || u === 't' || u === 'ty') n *= 1e9;
        else if (u === 'm' || u === 'tr') n *= 1e6;
        else if (u === 'k') n *= 1e3;
        return Math.round(n);
      };

      const gmv = f.gmv.value !== '' ? Number(f.gmv.value) : (parseNumTxt(/gmv[^\d]{0,16}([\d.,]+\s*(?:[bmk]|tr|ty|t)?)/i) || p.gmv || 0);
      const liveGmv = f.liveGmv.value !== '' ? Number(f.liveGmv.value) : (parseNumTxt(/live\s*gmv[^\d]{0,16}([\d.,]+\s*(?:[bmk]|tr|ty|t)?)/i) || p.liveGmv || 0);
      const itemsSold = f.itemsSold.value !== '' ? Number(f.itemsSold.value) : (parseNumTxt(/(?:items?\s*sold|units?\s*sold|sản phẩm đã bán|sp bán)[^\d]{0,16}([\d.,]+\s*[kmb]?)/i) || p.itemsSold || 0);
      const avgViews = f.avgViews.value !== '' ? Number(f.avgViews.value) : (parseNumTxt(/(?:avg\.?\s*views?|lượt xem trung bình)[^\d]{0,16}([\d.,]+\s*[kmb]?)/i) || p.avgViews || 0);
      const erMatch = txt.match(/(?:engagement\s*rate|tỷ lệ tương tác)[^\d]{0,12}(\d+(?:[.,]\d+)?)\s*%/i);
      const erVal = erMatch ? parseFloat(erMatch[1].replace(',', '.')) : p.engagementRate;
      const genderMatch = txt.match(/(?:nữ|female)[^\d]{0,8}(\d{1,3}(?:\.\d+)?%)/i);
      const genderSplit = f.genderSplit.value.trim() || (genderMatch ? `Nữ ${genderMatch[1]}` : p.genderSplit);
      const ageMatch = txt.match(/(18\s*[-–]\s*24|25\s*[-–]\s*34|35\s*[-–]\s*44|35\+)[^\n]{0,20}/i);
      const ageRange = f.ageRange.value.trim() || (ageMatch ? ageMatch[0].trim() : p.ageRange);
      const region = f.region.value.trim() || p.region;
      const niche = f.niche.value.trim() || p.niche;
      const now = new Date().toISOString();

      const targetObj = p.inSystem && window.db
        ? (window.db.kocs || []).find(k => k.id === p.id)
        : (state.liveCandidate && state.liveCandidate.id === p.id ? state.liveCandidate.rawKoc : null);

      if (targetObj) {
        targetObj.niche = niche || targetObj.niche || '';
        targetObj.avgViews = avgViews || targetObj.avgViews || 0;
        targetObj.persona = Object.assign({}, targetObj.persona || {}, { genderSplit, ageRange, region });
        targetObj.partCompass = Object.assign({}, targetObj.partCompass || {}, { gmv, liveGmv, itemsSold, updatedAt: now });
        targetObj.growth = Object.assign({}, targetObj.growth || {}, { prevGmv: gmv, gmv, liveGmv, itemsSold, avgViews, avgEngagementRate: erVal });
        targetObj.syncSource = 'TikTok.com + TikTok Shop Partner Center';
        targetObj.updatedAt = now;
        if (p.inSystem && typeof window.saveDB === 'function') window.saveDB();
        else state.liveCandidate = buildUnifiedProfile(targetObj, null);
      }

      if (typeof window.closeModal === 'function') window.closeModal();
      if (typeof window.showToast === 'function') window.showToast(`✅ Đã gộp dữ liệu TikTok.com + Partner Center cho ${p.name}!`, 'success');
      if (typeof window.renderApp === 'function') window.renderApp();
    },
    openLiveApiModal: () => {
      if (typeof window.openModal !== 'function') return;
      const c = getLiveApiCfg();
      const body = `
        <div style="padding:10px 12px;border-radius:10px;background:#ecfdf5;border:1px solid #6ee7b7;font-size:12.5px;color:#065f46;line-height:1.55;margin-bottom:12px">
          <b>⚡ Cách kích hoạt tìm trực tiếp BẤT KỲ <code>@username</code> nào trên <code>tiktok.com</code> trong 30 giây (Miễn phí):</b><br>
          • <b>Lựa chọn 1 (Nhanh nhất):</b> Vào <a href="https://www.searchapi.io/" target="_blank" rel="noopener noreferrer" style="font-weight:700">searchapi.io</a> → đăng nhập Google (miễn phí <b>100 lượt</b>, không cần thẻ) → copy <b>API Key</b> dán vào ô 1.<br>
          • <b>Lựa chọn 2 (Miễn phí hàng tháng):</b> Vào <a href="https://console.apify.com/settings/integrations" target="_blank" rel="noopener noreferrer" style="font-weight:700">console.apify.com</a> (tặng <b>$5/tháng</b> miễn phí mãi mãi) → copy <b>Personal API Token</b> dán vào ô 2.
        </div>
        <form id="kocLiveApiCfgForm" class="form-grid" onsubmit="window.PHS_KOC_DISCOVERY.saveLiveApiForm(event)">
          <div class="form-group full">
            <label class="form-label">1. SearchAPI.io API Key (Ưu tiên 1 — nhanh 1 giây)</label>
            <input type="password" class="form-control" name="searchApiKey" value="${esc(c.searchApiKey || '')}" placeholder="Dán SearchAPI Key...">
          </div>
          <div class="form-group full">
            <label class="form-label">2. Apify API Token (Ưu tiên 2 — $5/tháng miễn phí)</label>
            <input type="password" class="form-control" name="apifyToken" value="${esc(c.apifyToken || '')}" placeholder="apify_api_...">
          </div>
          <div class="form-group full" style="border-top:1px solid var(--border);padding-top:10px;margin-top:4px">
            <label class="form-label">3. Hoặc API nhà cung cấp khác (RapidAPI / EnsembleData / EchoTik)</label>
            <input class="form-control" name="providerEndpoint" value="${esc(c.providerEndpoint || '')}" placeholder="https://.../user/info?username={username}">
          </div>
          <div class="form-group">
            <label class="form-label">Provider API Key</label>
            <input type="password" class="form-control" name="providerApiKey" value="${esc(c.providerApiKey || '')}" placeholder="API Key...">
          </div>
          <div class="form-group">
            <label class="form-label">X-RapidAPI-Host (nếu dùng RapidAPI)</label>
            <input class="form-control" name="providerHost" value="${esc(c.providerHost || '')}" placeholder="tiktok-api23.p.rapidapi.com">
          </div>
        </form>
        <div style="font-size:11.5px;color:var(--text-3);margin-top:8px">
          🛡️ Khóa chỉ lưu cục bộ trên máy bạn (và gọi qua Supabase Edge Function <code>koc-live-lookup</code>), tuyệt đối không đưa lên GitHub. Để dùng chung cho cả team 15–35 nhân sự, Admin dán key vào <b>Supabase → Edge Functions → Secrets</b> (<code>SEARCHAPI_KEY</code> hoặc <code>APIFY_TOKEN</code>).
        </div>`;
      const foot = `
        <button type="button" class="btn" onclick="closeModal()">Đóng</button>
        <button type="submit" form="kocLiveApiCfgForm" class="btn btn-primary">💾 Lưu &amp; Kích hoạt tìm TikTok Live</button>`;
      window.openModal('⚙️ Cấu hình API Tìm kiếm KOC Trực tiếp từ TikTok.com', body, foot, true);
    },
    saveLiveApiForm: (e) => {
      e.preventDefault();
      const f = e.target;
      saveLiveApiCfg({
        searchApiKey: f.searchApiKey.value.trim(),
        apifyToken: f.apifyToken.value.trim(),
        providerEndpoint: f.providerEndpoint.value.trim(),
        providerApiKey: f.providerApiKey.value.trim(),
        providerHost: f.providerHost.value.trim()
      });
      if (typeof window.closeModal === 'function') window.closeModal();
      if (typeof window.showToast === 'function') window.showToast('✅ Đã lưu cấu hình API tìm TikTok Live! Hãy gõ bất kỳ @username nào để thử ngay.', 'success');
      if (typeof window.renderApp === 'function') window.renderApp();
    }
  };
})();
