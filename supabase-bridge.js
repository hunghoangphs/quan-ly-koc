/* ============================================================================
   PHS GROUP — KOC AFFILIATE HUB vNext (STAGE 1)
   Supabase Auth (Gmail + Password + Forgot/Reset Password)
   + 3-Role RBAC (Admin / Quản lý / Nhân viên) + Pending Approval Gate
   + Realtime PostgreSQL Sync & Admin Team/User Management
   Zero external CDN dependency — pure native Fetch + localStorage PWA safe.
   ============================================================================ */
(function () {
  'use strict';

  // Thong so cong khai du an Supabase PHS GROUP (an toan 100% nho Row-Level Security
  // va REVOKE ALL FROM anon — khong lo du lieu khi chua dang nhap va chua duoc Admin duyet)
  const DEFAULT_SUPABASE_URL = 'https://wzaipjogdgkxhxxqrghj.supabase.co';
  const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_Epzf8m52B4_guEyl1DvcUA_1qr0QKM4';

  const CFG_KEY = 'phs_supabase_cfg_v1';
  const AUTH_KEY = 'phs_supabase_auth_v1';
  const PROFILE_KEY = 'phs_supabase_profile_v1';

  let syncTimer = null;
  let syncInFlight = null;
  let tokenRefresh = null;
  let lastSyncAt = 0;
  let pushInFlight = null;
  let localChangeVersion = 0;
  let pushTimer = null;
  let hasPendingPush = false;
  let recoveryTokens = null;
  let lastSnapshotHashes = { kocs: {}, products: {}, contracts: {}, feeAgreements: {}, samples: {}, affiliateOrders: {} };

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(msg, type) {
    if (typeof window.showToast === 'function') window.showToast(msg, type || 'info');
    else console.log('[PHS-SB]', type || 'info', msg);
  }

  /* --------------------------------------------------------------------------
     1. CONFIGURATION MANAGEMENT
     -------------------------------------------------------------------------- */
  function getConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.url && parsed.anonKey) {
          return { url: parsed.url.replace(/\/+$/, ''), anonKey: parsed.anonKey.trim() };
        }
      }
    } catch (_) {}
    if (DEFAULT_SUPABASE_URL && DEFAULT_SUPABASE_ANON_KEY) {
      return { url: DEFAULT_SUPABASE_URL.replace(/\/+$/, ''), anonKey: DEFAULT_SUPABASE_ANON_KEY.trim() };
    }
    return null;
  }

  function saveConfig(url, anonKey) {
    const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
    const cleanKey = String(anonKey || '').trim();
    if (!cleanUrl || !cleanKey) {
      localStorage.removeItem(CFG_KEY);
      return null;
    }
    const cfg = { url: cleanUrl, anonKey: cleanKey };
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    return cfg;
  }

  function isConfigured() {
    return Boolean(getConfig());
  }

  /* --------------------------------------------------------------------------
     2. AUTH TOKEN STORAGE & REFRESH (GoTrue REST API)
     -------------------------------------------------------------------------- */
  function getStoredAuth() {
    try {
      const raw = localStorage.getItem(AUTH_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  function setStoredAuth(authObj) {
    if (!authObj) {
      localStorage.removeItem(AUTH_KEY);
      localStorage.removeItem(PROFILE_KEY);
      return;
    }
    const expiresIn = Number(authObj.expires_in || 3600);
    const saved = {
      access_token: authObj.access_token,
      refresh_token: authObj.refresh_token,
      expires_at: authObj.expires_at ? Number(authObj.expires_at) : Math.floor(Date.now() / 1000) + expiresIn,
      user: authObj.user || null
    };
    localStorage.setItem(AUTH_KEY, JSON.stringify(saved));
  }

  function getStoredProfile() {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  function setStoredProfile(prof) {
    if (!prof) { localStorage.removeItem(PROFILE_KEY); return; }
    localStorage.setItem(PROFILE_KEY, JSON.stringify(prof));
  }

  async function sbFetch(path, options) {
    const cfg = getConfig();
    if (!cfg) throw new Error('Chưa cấu hình kết nối Supabase.');
    const opts = options || {};
    const headers = Object.assign({
      'apikey': cfg.anonKey,
      'Content-Type': 'application/json'
    }, opts.headers || {});

    if (opts.useAuth !== false) {
      const token = opts.overrideToken || (await getValidAccessToken());
      if (!token) throw Object.assign(new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'), { status: 401 });
      headers['Authorization'] = 'Bearer ' + token;
    }

    const res = await fetch(cfg.url + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined
    });

    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = { raw: text }; }

    if (!res.ok) {
      const msg = (json && (json.msg || json.error_description || json.message || json.error)) || ('HTTP ' + res.status);
      const err = new Error(translateAuthError(msg));
      err.status = res.status;
      err.raw = json;
      throw err;
    }
    return json;
  }

  function translateAuthError(msg) {
    const m = String(msg || '');
    const low = m.toLowerCase();
    if (low.includes('invalid login credentials')) return 'Sai địa chỉ Gmail hoặc mật khẩu. Vui lòng kiểm tra lại.';
    if (low.includes('email not confirmed')) return 'Gmail chưa được xác nhận. Vui lòng kiểm tra hộp thư (hoặc mục Thư rác) để bấm link xác nhận.';
    if (low.includes('user already registered')) return 'Địa chỉ Gmail này đã được đăng ký. Hãy chuyển sang tab Đăng nhập hoặc Quên mật khẩu.';
    if (low.includes('password should be at least')) return 'Mật khẩu phải có ít nhất 8 ký tự.';
    if (low.includes('rate limit') || low.includes('too many requests')) return 'Gửi quá nhiều yêu cầu. Vui lòng thử lại sau 1–2 phút.';
    return m;
  }

  async function getValidAccessToken() {
    const auth = getStoredAuth();
    if (!auth || !auth.access_token) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (auth.expires_at && auth.expires_at - nowSec > 90) {
      return auth.access_token;
    }
    if (!auth.refresh_token) return auth.expires_at > nowSec ? auth.access_token : null;
    if (!tokenRefresh) {
      tokenRefresh = refreshAccessToken(auth.refresh_token).finally(() => { tokenRefresh = null; });
    }
    return tokenRefresh;
  }

  async function refreshAccessToken(refreshToken) {
    try {
      const refreshed = await sbFetch('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        useAuth: false,
        body: { refresh_token: refreshToken }
      });
      if (getStoredAuth()?.refresh_token !== refreshToken) return getStoredAuth()?.access_token || null;
      if (refreshed && refreshed.access_token) {
        setStoredAuth(refreshed);
        return refreshed.access_token;
      }
    } catch (e) {
      console.warn('[PHS-SB] Refresh token failed:', e.message);
      if (e.status === 400 || e.status === 401 || e.status === 403) {
        if (getStoredAuth()?.refresh_token === refreshToken) setStoredAuth(null);
        return getStoredAuth()?.access_token || null;
      }
      return null;
    }
    return null;
  }

  /* --------------------------------------------------------------------------
     3. AUTH FLOWS: SIGN IN / SIGN UP / FORGOT PASSWORD / RESET PASSWORD
     -------------------------------------------------------------------------- */
  async function signIn(email, password) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !password) throw new Error('Vui lòng nhập đầy đủ Gmail và mật khẩu.');
    const data = await sbFetch('/auth/v1/token?grant_type=password', {
      method: 'POST',
      useAuth: false,
      body: { email: cleanEmail, password }
    });
    setStoredAuth(data);
    const profile = await fetchMyProfile();
    syncLegacySessionFromProfile(profile);
    return profile;
  }

  async function signUp(email, password, fullName) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(fullName || '').trim();
    if (!cleanEmail.includes('@')) throw new Error('Vui lòng nhập địa chỉ Gmail hợp lệ.');
    if (!cleanEmail.endsWith('@gmail.com') && !cleanEmail.endsWith('@googlemail.com')) {
      throw new Error('Hệ thống yêu cầu đăng ký bằng địa chỉ Gmail (@gmail.com).');
    }
    if (String(password || '').length < 8) throw new Error('Mật khẩu cần tối thiểu 8 ký tự.');

    const redirectTo = window.location.origin + window.location.pathname;
    const data = await sbFetch('/auth/v1/signup', {
      method: 'POST',
      useAuth: false,
      body: {
        email: cleanEmail,
        password,
        data: { full_name: cleanName || cleanEmail.split('@')[0] },
        gotrue_meta_security: {},
        redirect_to: redirectTo
      }
    });

    if (data && data.access_token) {
      setStoredAuth(data);
      const profile = await fetchMyProfile();
      syncLegacySessionFromProfile(profile);
      return { needsEmailConfirm: false, profile };
    }
    return { needsEmailConfirm: true, email: cleanEmail };
  }

  async function sendPasswordReset(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail.includes('@')) throw new Error('Vui lòng nhập địa chỉ Gmail đã đăng ký.');
    const redirectTo = window.location.origin + window.location.pathname;
    await sbFetch('/auth/v1/recover', {
      method: 'POST',
      useAuth: false,
      body: { email: cleanEmail, redirect_to: redirectTo }
    });
    return true;
  }

  async function completePasswordReset(newPassword) {
    if (String(newPassword || '').length < 8) throw new Error('Mật khẩu mới cần tối thiểu 8 ký tự.');
    const token = (recoveryTokens && recoveryTokens.access_token) || (await getValidAccessToken());
    if (!token) throw new Error('Liên kết đặt lại mật khẩu đã hết hạn. Vui lòng yêu cầu gửi lại email.');
    await sbFetch('/auth/v1/user', {
      method: 'PUT',
      overrideToken: token,
      body: { password: newPassword }
    });
    recoveryTokens = null;
    if (window.location.hash && window.location.hash.includes('type=recovery')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return true;
  }

  async function signOut() {
    try {
      const token = await getValidAccessToken();
      if (token) {
        await sbFetch('/auth/v1/logout', { method: 'POST', overrideToken: token });
      }
    } catch (_) {}
    setStoredAuth(null);
    stopRealtimePolling();
    try {
      localStorage.removeItem('phs_koc_session_verified_v1');
      localStorage.removeItem('phs_koc_session_v1');
    } catch (_) {}
    renderAuthOverlay(true);
    toast('Đã đăng xuất an toàn khỏi hệ thống Trang Trần.', 'info');
  }

  async function fetchMyProfile() {
    const auth = getStoredAuth();
    if (!auth || !auth.user || !auth.user.id) return null;
    const rows = await sbFetch(
      `/rest/v1/profiles?id=eq.${encodeURIComponent(auth.user.id)}&select=id,email,full_name,role,status,team_id,staff_code,phone,approved_at,teams(id,code,name,sample_weekly_limit)`
    );
    const prof = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (prof) setStoredProfile(prof);
    return prof;
  }

  function syncLegacySessionFromProfile(prof) {
    if (!prof || prof.status !== 'approved') return;
    const sess = {
      id: prof.id,
      username: prof.email,
      email: prof.email,
      name: prof.full_name || prof.email.split('@')[0],
      role: prof.role, // 'admin' | 'manager' | 'staff'
      status: prof.status,
      teamId: prof.team_id || '',
      teamName: (prof.teams && prof.teams.name) || '',
      sampleWeeklyLimit: (prof.teams && prof.teams.sample_weekly_limit) || 3,
      staffId: prof.staff_code || prof.id,
      kocId: '',
      provider: 'supabase'
    };
    try {
      localStorage.setItem('phs_koc_session_v1', JSON.stringify(sess));
      localStorage.setItem('phs_koc_session_verified_v1', '1');
    } catch (_) {}
  }

  /* --------------------------------------------------------------------------
     4. RBAC HELPERS (3 ROLES: admin | manager | staff)
     -------------------------------------------------------------------------- */
  function getCurrentRole() {
    if (isConfigured()) {
      const p = getStoredProfile();
      if (!p || p.status !== 'approved') return 'pending';
      return p.role || 'staff';
    }
    try {
      const s = JSON.parse(localStorage.getItem('phs_koc_session_v1') || 'null');
      return (s && s.role) || 'admin';
    } catch (_) { return 'admin'; }
  }

  const RBAC = {
    getRole: getCurrentRole,
    getProfile: getStoredProfile,
    isApproved: () => !isConfigured() || (getStoredProfile() && getStoredProfile().status === 'approved'),
    isAdmin: () => getCurrentRole() === 'admin',
    isManager: () => getCurrentRole() === 'manager',
    isStaff: () => getCurrentRole() === 'staff',
    isManagerOrAdmin: () => ['admin', 'manager'].includes(getCurrentRole()),
    canHardDelete: () => getCurrentRole() === 'admin',
    canExportBulkExcel: () => ['admin', 'manager'].includes(getCurrentRole()),
    canAccessSettings: () => getCurrentRole() === 'admin',
    roleLabel: (role) => role === 'admin' ? 'Admin' : role === 'manager' ? 'Quản lý' : role === 'staff' ? 'Nhân viên' : 'Chờ duyệt',
    roleBadgeClass: (role) => role === 'admin' ? 'badge-danger' : role === 'manager' ? 'badge-warning' : role === 'staff' ? 'badge-primary' : 'badge-neutral'
  };

  /* --------------------------------------------------------------------------
     5. DATA SYNC: SUPABASE POSTGRESQL (RLS-SCOPED) <-> APP STATE `window.db`
     -------------------------------------------------------------------------- */
  function mapKocFromSb(row) {
    const pc = row.part_compass || {};
    return {
      id: row.id,
      name: row.name,
      handle: row.tiktok_handle || '',
      channelId: row.channel_id || '',
      avatarUrl: row.avatar_url || '',
      channelUrl: row.channel_url || '',
      platform: row.platform || 'TikTok',
      kocGroup: row.koc_group === 'care' ? 'care' : 'net',
      teamId: row.team_id || '',
      ownerId: row.owner_id || '',
      staffId: row.owner_id || row.legacy_staff_id || '',
      status: row.status || 'active',
      pilotStage: row.pilot_stage || '',
      tier: row.tier || '',
      niche: row.niche || '',
      followers: row.followers || '',
      followerCount: Number(row.follower_count || 0),
      avgViews: Number(row.avg_views || 0),
      heartCount: Number(row.heart_count || 0),
      videoCount: Number(row.video_count || 0),
      rating: Number(row.rating || 0),
      phone: row.phone || '',
      zalo: row.zalo || '',
      address: row.address || '',
      sharePct: row.share_pct || '',
      feeEndDate: row.fee_end_date || '',
      feeStatus: row.fee_status || '',
      oauthStatus: row.oauth_status || 'not_connected',
      syncSource: row.sync_source || 'supabase',
      lastSyncedAt: row.last_synced_at || row.updated_at,
      tags: Array.isArray(row.tags) ? row.tags.join(', ') : String(row.tags || ''),
      persona: row.persona || {},
      partCompass: pc,
      growth: pc.growth || { prevGmv: Number(pc.gmv || 0), gmv: Number(pc.gmv || 0), liveGmv: Number(pc.liveGmv || 0), itemsSold: Number(pc.itemsSold || 0) },
      topVideos: Array.isArray(row.top_videos) ? row.top_videos : [],
      growthHistory: Array.isArray(row.growth_history) ? row.growth_history : [],
      assignedProductIds: Array.isArray(row.extra?.assignedProductIds) ? row.extra.assignedProductIds : undefined,
      bio: (row.extra && row.extra.bio) || '',
      note: row.note || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function mapProductFromSb(row) {
    return {
      id: row.id,
      sku: row.sku || row.product_id || row.id,
      productId: row.product_id || row.sku || row.id,
      name: row.name,
      category: row.category || '',
      price: Number(row.price || 0),
      stock: Number(row.stock || 0),
      unit: row.unit || 'cái',
      soldCount: Number(row.sold_count || 0),
      rating: Number(row.rating || 0),
      imageUrl: row.image_url || '',
      productUrl: row.product_url || '',
      tapLink: row.tap_link || '',
      linkSource: row.link_source || (row.tap_link ? 'tap' : 'tiktok'),
      sourceTier: row.source_tier || 'manual',
      baseCommPct: Number(row.base_comm_pct || 0),
      tapCommPct: Number(row.tap_comm_pct || 0),
      tapAdsPct: Number(row.ads_comm_pct || 0),
      hasFreeSample: Boolean(row.has_free_sample),
      tapCampaign: row.tap_campaign || '',
      yellowWarning: Boolean(row.yellow_warning),
      warningNote: row.warning_note || '',
      classification: row.classification || 'test',
      score100: Number(row.score_100 || 0),
      shopName: row.shop_name || '',
      shopCredibilityScore: Number(row.shop_credibility_score || 0),
      shopShippingNote: row.shop_shipping_note || '',
      active: row.active !== false,
      note: row.note || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function mapContractFromSb(row) {
    const ex = (row.extra && typeof row.extra === 'object') ? row.extra : {};
    const sentDateStr = ex.sentDate || (row.sent_at ? String(row.sent_at).slice(0, 10) : '') || row.signed_date || '';
    const trCode = row.tracking_code || ex.contractTrackingCode || '';
    const trCar = row.carrier || ex.contractCarrier || '';
    const isSent = ex.contractSent !== undefined ? Boolean(ex.contractSent) : Boolean(row.sent_at || trCode || row.koc_received || row.koc_returned);
    return {
      id: row.id,
      code: row.code || row.id,
      kocId: row.koc_id || '',
      partyType: row.party_type || 'koc',
      partyName: row.party_name || '',
      title: row.title || 'Hợp đồng KOC PHS GROUP',
      teamId: row.team_id || '',
      ownerId: row.owner_id || '',
      staffId: row.owner_id || row.legacy_staff_id || '',
      trackingCode: trCode,
      contractTrackingCode: trCode,
      carrier: trCar,
      contractCarrier: trCar,
      contractSent: isSent,
      sentDate: sentDateStr,
      sentAt: row.sent_at || '',
      kocReceivedContract: Boolean(row.koc_received),
      receivedAt: row.received_at || '',
      kocReturnedContract: Boolean(row.koc_returned),
      returnedAt: row.returned_at || '',
      signedDate: row.signed_date || '',
      startDate: row.start_date || '',
      endDate: row.end_date || '',
      reminderDays: Number(row.deadline_days || 10),
      renewalStatus: row.renewal_status || 'active',
      commitments: row.commitments || '',
      proofImageUrl: row.proof_image_url || '',
      contractImageUrl: row.proof_image_url || ex.contractImageUrl || '',
      lastTrackingStatus: ex.lastTrackingStatus || '',
      lastTrackingCheckedAt: ex.lastTrackingCheckedAt || '',
      trackingAlert: ex.trackingAlert || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function mapFeeFromSb(row) {
    return {
      id: row.id,
      kocId: row.koc_id || '',
      handle: row.handle || '',
      name: row.name || '',
      avatarUrl: row.avatar_url || '',
      sharePct: row.share_pct || '',
      feeStartDate: row.fee_start_date || '',
      feeEndDate: row.fee_end_date || '',
      status: row.status || '',
      statusKey: row.status_key || '',
      remarks: row.remarks || '',
      followers: row.followers || '',
      category: row.category || '',
      source: row.source || 'TikTok Shop Partner Center',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function mapAssignFromSb(row) {
    const extra = row.extra || {};
    const qty = Number(extra.qty ?? (row.assignment_type === 'link_only' ? 0 : 1));
    return {
      id: row.id,
      kocId: row.koc_id,
      productId: row.product_id || '',
      productName: row.product_name || '',
      imageUrl: row.product_image || '',
      assignmentType: row.assignment_type || 'physical_sample',
      teamId: row.team_id || '',
      ownerId: row.owner_id || '',
      staffId: row.owner_id || '',
      tapLink: row.link_source === 'tap' ? (row.link_used || '') : '',
      productUrl: row.link_used || '',
      linkSource: row.link_source || 'tap',
      trackingCode: row.tracking_code || '',
      carrier: row.carrier || '',
      shippingStatus: row.shipping_status || 'pending',
      status: row.shipping_status || 'pending',
      shippedAt: row.shipped_at || '',
      deliveredAt: row.delivered_at || '',
      videosRequired: Number(row.videos_required || 1),
      videosPosted: Number(row.videos_posted || 0),
      videos: Array.isArray(row.extra && row.extra.videos) ? row.extra.videos : [],
      qty,
      qtySent: Number(extra.qtySent ?? qty),
      qtyReceived: Number(extra.qtyReceived ?? (row.shipping_status === 'received' ? qty : 0)),
      code: extra.code || row.id,
      sourceType: extra.sourceType || 'external',
      deadline: extra.deadline || '',
      receivedDate: extra.receivedDate || String(row.delivered_at || '').slice(0, 10),
      tiktokProductId: extra.tiktokProductId || '',
      partnerStatus: extra.partnerStatus || 'not_added',
      tapCommPct: extra.tapCommPct ?? null,
      cancelled: extra.cancelled ?? (row.shipping_status === 'returned'),
      priority: extra.priority || 'normal',
      lastRemindedAt: extra.lastRemindedAt || '',
      lastTrackingStatus: extra.lastTrackingStatus || '',
      lastTrackingCheckedAt: extra.lastTrackingCheckedAt || '',
      trackingAlert: extra.trackingAlert || '',
      followUpStatus: extra.followUpStatus || 'open',
      followUpDate: extra.followUpDate || '',
      followUpNote: extra.followUpNote || '',
      sentDate: (row.extra && row.extra.sentDate) || (row.shipped_at ? String(row.shipped_at).slice(0, 10) : String(row.created_at || '').slice(0, 10)),
      orders: Number(row.orders_count || 0),
      gmv: Number(row.gmv || 0),
      commission: Number(row.commission || 0),
      approvalStatus: row.approval_status || 'auto_approved',
      proofImageUrl: row.proof_image_url || '',
      note: row.note || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  function mapOrderFromSb(row) {
    return {
      id: row.id,
      orderId: row.order_id || row.id,
      kocId: row.koc_id || '',
      kocHandle: row.koc_handle || '',
      creatorHandle: row.koc_handle || '',
      productId: row.product_id || '',
      productName: row.product_name || '',
      productImage: row.product_image || '',
      shopName: row.shop_name || '',
      status: row.status || 'new',
      qty: Number(row.qty || 1),
      gmv: Number(row.gmv || 0),
      commission: Number(row.commission || 0),
      orderDate: row.order_date || row.created_at,
      createdAt: row.order_date || row.created_at,
      updatedAt: row.updated_at,
      ownerId: row.owner_id || '',
      teamId: row.team_id || '',
      source: row.source_tier || 'part_csv'
    };
  }

  function toSbOrder(order, profile) {
    const ownerId = order.ownerId || profile?.id;
    const teamId = order.teamId || profile?.team_id;
    const date = order.orderDate || order.createdAt;
    return {
      id: String(order.id),
      order_id: order.orderId || String(order.id),
      koc_id: order.kocId || null,
      koc_handle: order.creatorHandle || order.kocHandle || '',
      product_id: order.productId || '',
      product_name: order.productName || '',
      product_image: order.productImage || '',
      shop_name: order.shopName || '',
      status: order.status || 'new',
      qty: Number(order.qty) || 1,
      gmv: Number(order.gmv) || 0,
      commission: Number(order.commission) || 0,
      order_date: date && Number.isFinite(Date.parse(date)) ? date : null,
      source_tier: order.source || 'part_csv',
      owner_id: isValidUuid(ownerId) ? ownerId : null,
      team_id: isValidUuid(teamId) ? teamId : null
    };
  }

  async function pullAllFromSupabase(silent) {
    if (!isConfigured() || !RBAC.isApproved()) {
      if (!silent) toast('Đăng nhập bằng tài khoản đã được duyệt để đồng bộ.', 'warning');
      return false;
    }
    if (!syncInFlight) {
      syncInFlight = runSupabasePull().finally(() => { syncInFlight = null; });
    }
    try {
      await syncInFlight;
      if (!silent) toast('Đã đồng bộ dữ liệu Supabase.', 'success');
      return true;
    } catch (err) {
      if (!silent) toast('Đồng bộ chưa hoàn tất. ' + err.message, 'danger');
      if (!getStoredAuth()) renderAuthOverlay(true);
      return false;
    }
  }

  async function runSupabasePull() {
    if (pushInFlight) await pushInFlight;
    if (hasPendingPush && !(await pushChangesToSupabase(true))) {
      throw new Error('Thay đổi trên thiết bị vẫn đang chờ lưu. Hãy thử đồng bộ lại.');
    }
    const versionBeforePull = localChangeVersion;
    const token = await getValidAccessToken();
    if (!token) {
      const expired = !getStoredAuth();
      throw Object.assign(new Error(expired
        ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
        : 'Không thể làm mới phiên đăng nhập. Kiểm tra mạng rồi thử lại.'), { status: expired ? 401 : 503 });
    }
    const role = RBAC.getRole();
    const paths = [
      '/rest/v1/kocs?select=*&order=updated_at.desc&limit=1500',
      '/rest/v1/products?select=*&order=updated_at.desc&limit=1000',
      '/rest/v1/koc_contracts?select=*&order=updated_at.desc&limit=500',
      '/rest/v1/fee_agreements?select=*&order=updated_at.desc&limit=500',
      '/rest/v1/koc_product_assignments?select=*&order=updated_at.desc&limit=2000',
      '/rest/v1/affiliate_orders?select=*&order=created_at.desc&limit=2000',
      '/rest/v1/teams?select=*&order=name.asc',
      '/rest/v1/profiles?select=id,email,full_name,role,status,team_id,staff_code,phone,approved_at,created_at&order=created_at.desc'
    ];
    // Staff sees NET directory via safe view (stripped of phone/zalo/address)
    if (role === 'staff') {
      paths.push('/rest/v1/kocs_net_directory?select=*&order=updated_at.desc&limit=1000');
    }

    const notificationPath = '/rest/v1/notifications?select=id,title,body,link_view,category,severity,created_at&category=in.(sample_video_5d,tracking_17track)&is_read=eq.false&order=created_at.desc&limit=100';
    const [results, notices] = await Promise.all([
      Promise.all(paths.map(path => sbFetch(path, { overrideToken: token }))),
      sbFetch(notificationPath, { overrideToken: token }).catch(() => null)
    ]);
    if (localChangeVersion !== versionBeforePull || hasPendingPush) {
      throw new Error('Có thay đổi mới đang chờ lưu. Hãy thử đồng bộ lại.');
    }
    const [kocsRows, prodRows, contractRows, feeRows, assignRows, orderRows, teamRows, profRows, netDirRows] = results;

    if (typeof window.db === 'object' && window.db) {
      const localAssignments = new Map(window.db.kocs.map(k => [k.id, k.assignedProductIds]));
      const mappedKocs = (kocsRows || []).map(row => {
        const koc = mapKocFromSb(row);
        koc.assignedProductIds ??= localAssignments.get(koc.id) || [];
        return koc;
      });
      if (Array.isArray(netDirRows) && netDirRows.length) {
        const seen = new Set(mappedKocs.map(k => k.id));
        netDirRows.forEach(r => { if (!seen.has(r.id)) mappedKocs.push(mapKocFromSb(r)); });
      }
      window.db.kocs = mappedKocs;
      window.db.products = (prodRows || []).map(mapProductFromSb);
      window.db.contracts = (contractRows || []).map(mapContractFromSb);
      window.db.feeAgreements = (feeRows || []).map(mapFeeFromSb);
      window.db.samples = (assignRows || []).map(mapAssignFromSb);
      window.db.affiliateOrders = (orderRows || []).map(mapOrderFromSb);
      window.db.teams = teamRows || [];
      window.db.sampleVideoNotices = (notices || []).filter(n => n.category === 'sample_video_5d');
      window.db.trackingNotices = (notices || []).filter(n => n.category === 'tracking_17track');
      window.db.supabaseProfiles = profRows || [];
      window.db.staff = (profRows || [])
        .filter(p => p.status === 'approved')
        .map(p => ({ id: p.id, name: p.full_name || p.email, email: p.email, role: p.role, teamId: p.team_id || '' }));

      captureSnapshotHashes(window.db);
      if (typeof window.saveDB === 'function') window.saveDB(true);
      lastSyncAt = Date.now();
      if (typeof window.renderApp === 'function') window.renderApp();
    }
  }

  function hashItem(obj) {
    try { return JSON.stringify(obj); } catch (_) { return ''; }
  }

  function captureSnapshotHashes(dbObj) {
    if (!dbObj) return;
    ['kocs', 'products', 'contracts', 'feeAgreements', 'samples', 'affiliateOrders'].forEach(col => {
      const map = {};
      (dbObj[col] || []).forEach(item => { if (item && item.id) map[item.id] = hashItem(item); });
      lastSnapshotHashes[col] = map;
    });
  }

  function isValidUuid(v) {
    return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim());
  }

  function toSbKoc(k, prof) {
    const grp = k.kocGroup === 'net' ? 'net' : 'care';
    const rawTeam = k.teamId || (grp === 'care' && prof ? prof.team_id : null);
    const rawOwner = k.ownerId || (isValidUuid(k.staffId) ? k.staffId : null) || (grp === 'care' && prof ? prof.id : null);
    const tagsArr = Array.isArray(k.tags)
      ? k.tags.map(t => String(t).trim()).filter(Boolean)
      : String(k.tags || '').split(',').map(t => t.trim()).filter(Boolean);
    const pc = Object.assign({}, k.partCompass || {}, { growth: k.growth || {} });
    return {
      id: String(k.id),
      tiktok_handle: k.handle || '',
      name: k.name || k.handle || String(k.id),
      avatar_url: k.avatarUrl || '',
      channel_url: k.channelUrl || '',
      platform: k.platform || 'TikTok',
      koc_group: grp,
      team_id: isValidUuid(rawTeam) ? rawTeam : null,
      owner_id: isValidUuid(rawOwner) ? rawOwner : null,
      legacy_staff_id: !isValidUuid(k.staffId) ? String(k.staffId || '') : '',
      status: k.status || 'active',
      pilot_stage: k.pilotStage || '',
      tier: k.tier || '',
      niche: k.niche || '',
      followers: String(k.followers || ''),
      follower_count: Math.round(Number(k.followerCount || 0) || 0),
      avg_views: Math.round(Number(k.avgViews || 0) || 0),
      video_count: Math.round(Number(k.videoCount || 0) || 0),
      rating: Number(k.rating || 0) || 0,
      phone: k.phone || '',
      zalo: k.zalo || '',
      address: k.address || '',
      share_pct: String(k.sharePct || ''),
      fee_end_date: String(k.feeEndDate || ''),
      fee_status: String(k.feeStatus || ''),
      tags: tagsArr,
      persona: k.persona || {},
      part_compass: pc,
      top_videos: Array.isArray(k.topVideos) ? k.topVideos : [],
      growth_history: Array.isArray(k.growthHistory) ? k.growthHistory : [],
      extra: { bio: k.bio || '', assignedProductIds: Array.isArray(k.assignedProductIds) ? k.assignedProductIds : [] },
      note: k.note || ''
    };
  }

  function toSbProduct(p, prof) {
    return {
      id: String(p.id),
      product_id: p.productId || p.sku || String(p.id),
      sku: p.sku || '',
      name: p.name || String(p.id),
      category: p.category || '',
      price: Number(p.price || 0) || 0,
      stock: Number(p.stock || 0) || 0,
      unit: p.unit || 'cái',
      sold_count: Number(p.soldCount || 0) || 0,
      rating: Number(p.rating || 0) || 0,
      image_url: p.imageUrl || '',
      product_url: p.productUrl || '',
      tap_link: p.tapLink || '',
      link_source: p.tapLink ? 'tap' : (p.linkSource || 'tiktok'),
      source_tier: ['tap', 'tiktok_api', 'part_csv', 'manual'].includes(p.sourceTier) ? p.sourceTier : (p.tapLink ? 'tap' : 'manual'),
      base_comm_pct: Number(p.baseCommPct || p.tapCommPct || 0) || 0,
      tap_comm_pct: Number(p.tapCommPct || 0) || 0,
      ads_comm_pct: Number(p.tapAdsPct || 0) || 0,
      has_free_sample: Boolean(p.hasFreeSample),
      tap_campaign: p.tapCampaign || '',
      yellow_warning: Boolean(p.yellowWarning),
      warning_note: p.warningNote || '',
      classification: ['test', 'scale', 'stop'].includes(p.classification) ? p.classification : 'test',
      score_100: Number(p.score100 || 0) || 0,
      shop_name: p.shopName || '',
      shop_credibility_score: Number(p.shopCredibilityScore || 0) || 0,
      shop_shipping_note: p.shopShippingNote || '',
      active: p.active !== false,
      note: p.note || '',
      created_by: prof ? prof.id : null
    };
  }

  function toSbContract(c, prof) {
    const rawTeam = c.teamId || (prof ? prof.team_id : null);
    const rawOwner = c.ownerId || (isValidUuid(c.staffId) ? c.staffId : null) || (prof ? prof.id : null);
    const trCode = c.contractTrackingCode || c.trackingCode || '';
    const trCar = c.contractCarrier || c.carrier || '';
    const sentIso = c.sentAt || (c.sentDate ? (String(c.sentDate).length === 10 ? c.sentDate + 'T00:00:00Z' : c.sentDate) : null);
    return {
      id: String(c.id),
      code: c.code || String(c.id),
      party_name: c.partyName || '',
      party_type: c.partyType || 'koc',
      title: c.title || 'Hợp đồng KOC PHS GROUP',
      team_id: isValidUuid(rawTeam) ? rawTeam : null,
      owner_id: isValidUuid(rawOwner) ? rawOwner : null,
      tracking_code: trCode,
      carrier: trCar,
      sent_at: sentIso,
      koc_received: Boolean(c.kocReceivedContract),
      received_at: c.receivedAt || null,
      koc_returned: Boolean(c.kocReturnedContract),
      returned_at: c.returnedAt || null,
      signed_date: String(c.signedDate || ''),
      start_date: String(c.startDate || ''),
      end_date: String(c.endDate || ''),
      deadline_days: Number(c.reminderDays || 10) || 10,
      renewal_status: c.renewalStatus || 'active',
      commitments: c.commitments || '',
      proof_image_url: c.contractImageUrl || c.proofImageUrl || '',
      extra: {
        contractSent: Boolean(c.contractSent),
        sentDate: c.sentDate || '',
        contractTrackingCode: trCode,
        contractCarrier: trCar,
        contractImageUrl: c.contractImageUrl || c.proofImageUrl || '',
        lastTrackingStatus: c.lastTrackingStatus || '',
        lastTrackingCheckedAt: c.lastTrackingCheckedAt || '',
        trackingAlert: c.trackingAlert || ''
      }
    };
  }

  function toSbAssign(s, prof) {
    const rawTeam = s.teamId || (prof ? prof.team_id : null);
    const rawOwner = (isValidUuid(s.staffId) ? s.staffId : null) || s.ownerId || (prof ? prof.id : null);
    return {
      id: String(s.id),
      koc_id: String(s.kocId),
      product_id: s.productId || '',
      product_name: s.productName || '',
      product_image: s.imageUrl || '',
      assignment_type: s.assignmentType === 'link_only' ? 'link_only' : 'physical_sample',
      team_id: isValidUuid(rawTeam) ? rawTeam : null,
      owner_id: isValidUuid(rawOwner) ? rawOwner : null,
      link_used: s.tapLink || s.productUrl || '',
      link_source: s.tapLink ? 'tap' : (s.linkSource || 'tiktok'),
      tracking_code: s.trackingCode || '',
      carrier: s.carrier || '',
      shipping_status: s.shippingStatus || s.status || 'pending',
      videos_required: Number(s.videosRequired || 1) || 1,
      videos_posted: Array.isArray(s.videos) && s.videos.length ? s.videos.length : Number(s.videosPosted || 0),
      orders_count: Number(s.orders || 0) || 0,
      gmv: Number(s.gmv || 0) || 0,
      commission: Number(s.commission || 0) || 0,
      approval_status: ['auto_approved', 'pending_manager', 'approved', 'rejected'].includes(s.approvalStatus)
        ? s.approvalStatus : 'auto_approved',
      proof_image_url: s.proofImageUrl || '',
      extra: {
        videos: Array.isArray(s.videos) ? s.videos : [],
        qty: Number(s.qty ?? s.qtySent ?? 1),
        qtySent: Number(s.qtySent ?? s.qty ?? 1),
        qtyReceived: Number(s.qtyReceived ?? 0),
        sentDate: s.sentDate || '',
        receivedDate: s.receivedDate || '',
        code: s.code || '',
        sourceType: s.sourceType || 'external',
        deadline: s.deadline || '',
        tiktokProductId: s.tiktokProductId || '',
        partnerStatus: s.partnerStatus || 'not_added',
        tapCommPct: s.tapCommPct ?? null,
        cancelled: Boolean(s.cancelled),
        priority: s.priority || 'normal',
        lastRemindedAt: s.lastRemindedAt || '',
        lastTrackingStatus: s.lastTrackingStatus || '',
        lastTrackingCheckedAt: s.lastTrackingCheckedAt || '',
        trackingAlert: s.trackingAlert || '',
        followUpStatus: s.followUpStatus || 'open',
        followUpDate: s.followUpDate || '',
        followUpNote: s.followUpNote || ''
      },
      note: s.note || ''
    };
  }

  function toSbFee(f, prof) {
    const rawTeam = f.teamId || (prof ? prof.team_id : null);
    const rawOwner = f.ownerId || (prof ? prof.id : null);
    return {
      id: String(f.id),
      handle: f.handle || '',
      name: f.name || '',
      avatar_url: f.avatarUrl || '',
      share_pct: String(f.sharePct || ''),
      fee_start_date: String(f.feeStartDate || ''),
      fee_end_date: String(f.feeEndDate || ''),
      status: f.status || '',
      status_key: f.statusKey || '',
      remarks: f.remarks || '',
      followers: String(f.followers || ''),
      category: f.category || '',
      source: f.source || 'TikTok Shop Partner Center',
      team_id: isValidUuid(rawTeam) ? rawTeam : null,
      owner_id: isValidUuid(rawOwner) ? rawOwner : null
    };
  }

  function pushChangesToSupabase(silent = false) {
    if (!isConfigured() || !RBAC.isApproved() || !window.db) return Promise.resolve(false);
    if (!pushInFlight) {
      pushInFlight = runSupabasePush(silent).finally(() => { pushInFlight = null; });
    }
    return pushInFlight;
  }

  async function runSupabasePush(silent) {
    hasPendingPush = false;
    const prof = getStoredProfile();
    const mapping = [
      ['kocs', 'kocs', toSbKoc],
      ['products', 'products', toSbProduct],
      ['contracts', 'koc_contracts', toSbContract],
      ['feeAgreements', 'fee_agreements', toSbFee],
      ['samples', 'koc_product_assignments', toSbAssign],
      ['affiliateOrders', 'affiliate_orders', toSbOrder]
    ];
    let pushedCount = 0;
    for (const [col, tbl, mapper] of mapping) {
      const prev = lastSnapshotHashes[col] || {};
      const changed = (window.db[col] || []).filter(item => {
        if (!item || !item.id) return false;
        if (col === 'samples' && !item.kocId) return false;
        return prev[item.id] !== hashItem(item);
      });
      if (!changed.length) continue;
      try {
        const hashes = changed.map(item => [item.id, hashItem(item)]);
        const rows = changed.map(x => mapper(x, prof));
        await upsertTable(tbl, rows);
        hashes.forEach(([id, hash]) => { lastSnapshotHashes[col][id] = hash; });
        pushedCount += rows.length;
      } catch (e) {
        hasPendingPush = true;
        console.warn(`[PHS-SB] push ${tbl} skipped/error:`, e.message);
        if (!silent) toast(`⚠️ Chưa lưu được lên Supabase (${tbl}): ${e.message}`, 'warning');
      }
    }
    if (pushedCount > 0) {
      writeAuditLog('sync_push', 'batch', String(pushedCount), `Đồng bộ ${pushedCount} bản ghi lên Supabase`);
    }
    return !hasPendingPush;
  }

  function schedulePush() {
    if (!isConfigured() || !RBAC.isApproved()) return;
    localChangeVersion++;
    hasPendingPush = true;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushChangesToSupabase(); }, 350);
  }

  async function upsertTable(table, rowObj) {
    if (!isConfigured() || !RBAC.isApproved()) return null;
    return sbFetch(`/rest/v1/${table}?on_conflict=id`, {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
      body: rowObj
    });
  }

  async function writeAuditLog(action, entityType, entityId, summary) {
    if (!isConfigured() || !RBAC.isApproved()) return;
    const prof = getStoredProfile();
    try {
      await sbFetch('/rest/v1/audit_logs', {
        method: 'POST',
        headers: { 'Prefer': 'return=minimal' },
        body: {
          actor_id: prof ? prof.id : null,
          actor_email: prof ? prof.email : '',
          actor_name: prof ? prof.full_name : '',
          action,
          entity_type: entityType || '',
          entity_id: entityId || '',
          summary: summary || '',
          device: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'Mobile' : 'Desktop'
        }
      });
    } catch (_) {}
  }

  function startRealtimePolling() {
    stopRealtimePolling();
    if (!isConfigured() || !RBAC.isApproved()) return;
    syncTimer = setInterval(() => {
      if (document.visibilityState === 'visible') pullAllFromSupabase(true);
    }, 12000);
  }

  function stopRealtimePolling() {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  }

  /* --------------------------------------------------------------------------
     6. ADMIN ACTIONS: APPROVE/UPDATE USER, CREATE TEAM, CONFIGURE SUPABASE
     -------------------------------------------------------------------------- */
  async function adminApproveUser(userId, role, teamId, status) {
    if (!RBAC.isAdmin()) { toast('Chỉ tài khoản Admin mới có quyền duyệt người dùng.', 'danger'); return; }
    const prof = getStoredProfile();
    try {
      await sbFetch(`/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: {
          role: role || 'staff',
          team_id: teamId || null,
          status: status || 'approved',
          approved_by: prof ? prof.id : null,
          approved_at: status === 'approved' ? new Date().toISOString() : null
        }
      });
      await writeAuditLog('admin_update_user', 'profiles', userId, `Cập nhật user ${userId}: role=${role}, status=${status}`);
      toast('✅ Đã cập nhật phân quyền & trạng thái tài khoản!', 'success');
      await pullAllFromSupabase(true);
    } catch (e) {
      toast('Lỗi cập nhật tài khoản: ' + e.message, 'danger');
    }
  }

  async function adminCreateTeam(name, code, sampleWeeklyLimit) {
    if (!RBAC.isAdmin()) { toast('Chỉ tài khoản Admin mới được tạo Team.', 'danger'); return; }
    try {
      await sbFetch('/rest/v1/teams', {
        method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: {
          name: String(name || '').trim(),
          code: String(code || '').trim().toUpperCase(),
          sample_weekly_limit: Math.max(1, Number(sampleWeeklyLimit || 3))
        }
      });
      toast('✅ Đã tạo Team mới thành công!', 'success');
      await pullAllFromSupabase(true);
    } catch (e) {
      toast('Lỗi tạo Team: ' + e.message, 'danger');
    }
  }

  /* --------------------------------------------------------------------------
     7. AUTH OVERLAY UI (LOGIN / SIGNUP GMAIL / FORGOT / RESET / PENDING)
     -------------------------------------------------------------------------- */
  let authTab = 'login'; // 'login' | 'signup' | 'forgot' | 'setup'

  function renderAuthOverlay(forceShow) {
    const ov = document.getElementById('authOverlay');
    if (!ov) return false;

    // Neu dang mo link Dat lai mat khau tu Gmail (#access_token=...&type=recovery)
    if (recoveryTokens && isConfigured()) {
      ov.classList.add('open');
      ov.dataset.rendered = 'sb_recovery';
      ov.innerHTML = buildRecoveryCardHtml();
      return true;
    }

    if (!isConfigured()) {
      // Chua cau hinh Supabase -> nhường lai cho co che v6.0 cu (khong lam gian doan)
      return false;
    }

    const auth = getStoredAuth();
    const prof = getStoredProfile();

    // Da dang nhap & da duoc Admin duyet -> mo khoa App
    if (!forceShow && auth && auth.access_token && prof && prof.status === 'approved') {
      ov.classList.remove('open');
      return true;
    }

    ov.classList.add('open');
    ov.dataset.rendered = 'sb_auth';

    if (auth && auth.access_token && prof && prof.status === 'pending') {
      ov.innerHTML = buildPendingCardHtml(prof);
      return true;
    }
    if (auth && auth.access_token && prof && prof.status === 'disabled') {
      ov.innerHTML = buildDisabledCardHtml(prof);
      return true;
    }

    ov.innerHTML = buildAuthCardHtml();
    return true;
  }

  function buildAuthCardHtml() {
    const tabBtn = (id, label) => `
      <button type="button" onclick="window.PHS_SB.setAuthTab('${id}')"
        style="flex:1;padding:9px 6px;border:none;border-radius:8px;font-weight:700;font-size:12.5px;cursor:pointer;
               background:${authTab === id ? '#111827' : 'transparent'};
               color:${authTab === id ? '#fff' : '#4b5563'};transition:all .15s">
        ${label}
      </button>`;

    let formHtml = '';
    if (authTab === 'login') {
      formHtml = `
        <form class="form-grid" onsubmit="window.PHS_SB.handleLoginSubmit(event)">
          <div class="form-group full">
            <label class="form-label">Địa chỉ Gmail <span class="req">*</span></label>
            <input type="email" class="form-control" name="email" required autocomplete="email" placeholder="VD: tenban@gmail.com">
          </div>
          <div class="form-group full">
            <label class="form-label">Mật khẩu <span class="req">*</span></label>
            <input type="password" class="form-control" name="password" required autocomplete="current-password" placeholder="Nhập mật khẩu...">
          </div>
          <div class="form-group full" style="margin-top:4px">
            <button type="submit" class="btn btn-primary btn-block" id="sbLoginBtn">🔐 Đăng nhập Trang Trần</button>
          </div>
        </form>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-size:12px">
          <a href="javascript:void(0)" onclick="window.PHS_SB.setAuthTab('forgot')" style="color:#dc2626;font-weight:600">Quên mật khẩu qua Gmail?</a>
          <a href="javascript:void(0)" onclick="window.PHS_SB.setAuthTab('signup')" style="color:#2563eb;font-weight:600">Đăng ký tài khoản mới →</a>
        </div>`;
    } else if (authTab === 'signup') {
      formHtml = `
        <form class="form-grid" onsubmit="window.PHS_SB.handleSignupSubmit(event)">
          <div class="form-group full">
            <label class="form-label">Họ và tên <span class="req">*</span></label>
            <input class="form-control" name="full_name" required placeholder="VD: Nguyễn Minh Anh">
          </div>
          <div class="form-group full">
            <label class="form-label">Gmail công việc / cá nhân <span class="req">*</span></label>
            <input type="email" class="form-control" name="email" required autocomplete="email" placeholder="VD: minhanh@gmail.com">
          </div>
          <div class="form-group full">
            <label class="form-label">Mật khẩu (tối thiểu 8 ký tự) <span class="req">*</span></label>
            <input type="password" class="form-control" name="password" required minlength="8" autocomplete="new-password" placeholder="Ít nhất 8 ký tự...">
          </div>
          <div class="form-group full">
            <label class="form-label">Nhập lại mật khẩu <span class="req">*</span></label>
            <input type="password" class="form-control" name="password2" required minlength="8" autocomplete="new-password" placeholder="Nhập lại mật khẩu...">
          </div>
          <div class="form-group full" style="margin-top:4px">
            <button type="submit" class="btn btn-primary btn-block" id="sbSignupBtn">✨ Đăng ký bằng Gmail</button>
          </div>
        </form>
        <div style="font-size:11.5px;color:#6b7280;margin-top:10px;line-height:1.5;background:#f9fafb;padding:8px 10px;border-radius:8px;border:1px solid #e5e7eb">
          🛡️ Tài khoản mới sẽ ở trạng thái <b>Chờ duyệt</b> cho đến khi <b>Admin Trang Trần</b> kích hoạt và phân quyền (<i>Admin / Quản lý / Nhân viên</i>).
        </div>`;
    } else if (authTab === 'forgot') {
      formHtml = `
        <form class="form-grid" onsubmit="window.PHS_SB.handleForgotSubmit(event)">
          <div class="form-group full">
            <label class="form-label">Nhập Gmail đã đăng ký <span class="req">*</span></label>
            <input type="email" class="form-control" name="email" required placeholder="VD: tenban@gmail.com">
          </div>
          <div class="form-group full" style="margin-top:4px">
            <button type="submit" class="btn btn-primary btn-block" id="sbForgotBtn">📧 Gửi link đặt lại mật khẩu qua Gmail</button>
          </div>
        </form>
        <div style="font-size:12px;color:#6b7280;margin-top:10px;line-height:1.5">
          Hệ thống sẽ gửi đường dẫn đặt lại mật khẩu trực tiếp vào hộp thư Gmail của bạn. Nhớ kiểm tra cả mục <b>Thư rác / Spam</b> nếu chưa thấy sau 1 phút.
        </div>`;
    } else {
      const cfg = getConfig() || { url: '', anonKey: '' };
      formHtml = `
        <form class="form-grid" onsubmit="window.PHS_SB.handleSetupSubmit(event)">
          <div class="form-group full">
            <label class="form-label">Supabase Project URL <span class="req">*</span></label>
            <input class="form-control" name="url" required value="${escHtml(cfg.url)}" placeholder="https://xxxxxxxx.supabase.co">
          </div>
          <div class="form-group full">
            <label class="form-label">Supabase Publishable / Anon Key <span class="req">*</span></label>
            <input class="form-control" name="anonKey" required value="${escHtml(cfg.anonKey)}" placeholder="sb_publishable_... hoặc eyJhbGci...">
          </div>
          <div class="form-group full" style="display:flex;gap:8px;margin-top:4px">
            <button type="submit" class="btn btn-primary" style="flex:1">💾 Lưu &amp; Kết nối Supabase</button>
            <button type="button" class="btn" onclick="window.PHS_SB.setAuthTab('login')">Quay lại</button>
          </div>
        </form>`;
    }

    return `
      <div class="auth-card" style="max-width:430px">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">
          <img src="./icon-192.png?v=2" alt="Trang Trần" style="width:48px;height:48px;border-radius:50%;border:1px solid #e5e7eb;background:#fff">
          <div style="flex:1">
            <div style="font-weight:800;font-size:17px;color:#111827"><span style="color:#dc2626">Trang</span> Trần · KOC Affiliate Hub</div>
            <div style="font-size:12px;color:#6b7280">Hệ thống bảo mật Supabase · Phân quyền 3 cấp</div>
          </div>
          <button type="button" class="btn btn-xs" title="Cấu hình máy chủ Supabase" onclick="window.PHS_SB.setAuthTab('setup')">⚙️</button>
        </div>
        <div style="display:flex;gap:4px;background:#f3f4f6;padding:4px;border-radius:10px;margin-bottom:14px">
          ${tabBtn('login', 'Đăng nhập')}
          ${tabBtn('signup', 'Đăng ký Gmail')}
          ${tabBtn('forgot', 'Quên MK')}
        </div>
        <div id="sbAuthAlert"></div>
        ${formHtml}
      </div>`;
  }

  function buildPendingCardHtml(prof) {
    return `
      <div class="auth-card" style="max-width:440px;text-align:center">
        <div style="width:56px;height:56px;border-radius:14px;background:#fef3c7;color:#d97706;display:flex;align-items:center;justify-content:center;font-size:28px;margin:0 auto 12px">⏳</div>
        <h3 style="margin:0 0 6px;font-size:18px;font-weight:800">Tài khoản đang chờ Admin duyệt</h3>
        <p style="font-size:13px;color:#4b5563;line-height:1.55;margin:0 0 14px">
          Xin chào <b>${escHtml(prof.full_name || prof.email)}</b> (<code>${escHtml(prof.email)}</code>).<br>
          Tài khoản của bạn đã đăng ký thành công nhưng cần <b>Admin Trang Trần</b> kích hoạt và phân quyền (<i>Admin / Quản lý / Nhân viên</i>) trước khi truy cập dữ liệu.
        </p>
        <div style="display:flex;gap:8px;justify-content:center">
          <button type="button" class="btn btn-primary" onclick="window.PHS_SB.recheckApproval()">🔄 Kiểm tra trạng thái duyệt</button>
          <button type="button" class="btn" onclick="window.PHS_SB.signOut()">Đăng xuất</button>
        </div>
      </div>`;
  }

  function buildDisabledCardHtml(prof) {
    return `
      <div class="auth-card" style="max-width:440px;text-align:center">
        <div style="width:56px;height:56px;border-radius:14px;background:#fee2e2;color:#dc2626;display:flex;align-items:center;justify-content:center;font-size:28px;margin:0 auto 12px">🚫</div>
        <h3 style="margin:0 0 6px;font-size:18px;font-weight:800">Tài khoản đã bị tạm khóa</h3>
        <p style="font-size:13px;color:#4b5563;line-height:1.55;margin:0 0 14px">
          Tài khoản <code>${escHtml(prof.email)}</code> hiện đang ở trạng thái tạm khóa. Vui lòng liên hệ Admin Trang Trần để được hỗ trợ.
        </p>
        <button type="button" class="btn btn-danger" onclick="window.PHS_SB.signOut()">Đăng xuất</button>
      </div>`;
  }

  function buildRecoveryCardHtml() {
    return `
      <div class="auth-card" style="max-width:430px">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">
          <img src="./icon-192.png?v=2" alt="Trang Trần" style="width:44px;height:44px;border-radius:50%;background:#fff">
          <div>
            <div style="font-weight:800;font-size:16px">Đặt lại mật khẩu mới</div>
            <div style="font-size:12px;color:#6b7280">Trang Trần · Xác thực qua Gmail thành công</div>
          </div>
        </div>
        <div id="sbAuthAlert"></div>
        <form class="form-grid" onsubmit="window.PHS_SB.handleRecoverySubmit(event)">
          <div class="form-group full">
            <label class="form-label">Mật khẩu mới (tối thiểu 8 ký tự) <span class="req">*</span></label>
            <input type="password" class="form-control" name="password" required minlength="8" autocomplete="new-password">
          </div>
          <div class="form-group full">
            <label class="form-label">Nhập lại mật khẩu mới <span class="req">*</span></label>
            <input type="password" class="form-control" name="password2" required minlength="8" autocomplete="new-password">
          </div>
          <div class="form-group full">
            <button type="submit" class="btn btn-primary btn-block">🔐 Lưu mật khẩu mới</button>
          </div>
        </form>
      </div>`;
  }

  function setAuthAlert(msg, kind) {
    const box = document.getElementById('sbAuthAlert');
    if (!box) return;
    const bg = kind === 'success' ? '#ecfdf5' : kind === 'warning' ? '#fffbeb' : '#fef2f2';
    const bd = kind === 'success' ? '#10b981' : kind === 'warning' ? '#f59e0b' : '#ef4444';
    const fg = kind === 'success' ? '#065f46' : kind === 'warning' ? '#92400e' : '#991b1b';
    box.innerHTML = `<div style="padding:9px 11px;border-radius:8px;background:${bg};border:1px solid ${bd};color:${fg};font-size:12.5px;margin-bottom:12px;line-height:1.45">${escHtml(msg)}</div>`;
  }

  /* --------------------------------------------------------------------------
     8. ADMIN MANAGEMENT PANEL HTML (EMBEDDED IN STAFF/ACCOUNTS VIEW)
     -------------------------------------------------------------------------- */
  function renderAdminSupabasePanel() {
    const cfg = getConfig();
    if (!cfg) {
      return `
        <div class="card" style="margin-top:16px;border:1.5px solid #2563eb">
          <div class="card-header" style="background:#eff6ff">
            <h3 class="card-title" style="color:#1d4ed8">🚀 Nâng cấp Bảo mật Supabase Cloud (Giai đoạn 1 — Sẵn sàng kết nối)</h3>
            <button class="btn btn-sm btn-primary" onclick="window.PHS_SB.openSupabaseConfigModal()">⚡ Kết nối Supabase ngay</button>
          </div>
          <div style="padding:14px 16px;font-size:13px;line-height:1.6;color:var(--text-2)">
            Hệ thống đã sẵn sàng chuyển sang <b>Supabase PostgreSQL + Đăng ký/Quên mật khẩu qua Gmail + Phân quyền 3 cấp (Admin / Quản lý / Nhân viên)</b>.<br>
            Bấm nút <b>Kết nối Supabase ngay</b> để nhập <code>Project URL</code> và <code>Publishable / Anon Key</code> sau khi tạo dự án Supabase miễn phí.
          </div>
        </div>`;
    }

    if (!RBAC.isAdmin()) return '';

    const profiles = (window.db && Array.isArray(window.db.supabaseProfiles)) ? window.db.supabaseProfiles : [];
    const teams = (window.db && Array.isArray(window.db.teams)) ? window.db.teams : [];
    const pending = profiles.filter(p => p.status === 'pending');
    const others = profiles.filter(p => p.status !== 'pending');
    const teamOpts = (selectedId) =>
      `<option value="">— Chưa gán Team —</option>` +
      teams.map(t => `<option value="${escHtml(t.id)}" ${t.id === selectedId ? 'selected' : ''}>${escHtml(t.name)} (${escHtml(t.code)})</option>`).join('');

    return `
      <div class="card" style="margin-top:16px;border:1.5px solid ${pending.length ? '#dc2626' : '#10b981'}">
        <div class="card-header">
          <h3 class="card-title">
            🛡️ Quản trị Tài khoản Gmail, Duyệt User &amp; Phân Team (Supabase RLS)
            ${pending.length ? `<span class="badge badge-danger" style="margin-left:8px">${pending.length} Chờ duyệt</span>` : '<span class="badge badge-success" style="margin-left:8px">Đã kết nối Live</span>'}
          </h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm" onclick="window.PHS_SB.pullAllFromSupabase(false)">🔄 Tải lại từ Supabase</button>
            <button class="btn btn-sm btn-primary" onclick="window.PHS_SB.openCreateTeamModal()">+ Tạo Team mới</button>
            <button class="btn btn-sm" onclick="window.PHS_SB.openSupabaseConfigModal()">⚙️ Cấu hình Supabase</button>
          </div>
        </div>

        ${pending.length ? `
          <div style="padding:12px 16px;background:#fef2f2;border-bottom:1px solid #fecaca">
            <div style="font-weight:800;font-size:13px;color:#b91c1c;margin-bottom:8px">⏳ Tài khoản mới đăng ký bằng Gmail đang chờ Admin duyệt (${pending.length}):</div>
            ${pending.map(u => `
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:#fff;padding:10px 12px;border-radius:10px;border:1px solid #fca5a5;margin-bottom:8px">
                <div style="flex:1;min-width:180px">
                  <div style="font-weight:700">${escHtml(u.full_name || 'Chưa nhập tên')}</div>
                  <div style="font-size:12px;color:#6b7280">${escHtml(u.email)}</div>
                </div>
                <select id="apRole_${escHtml(u.id)}" class="form-control" style="width:140px;padding:6px 8px;font-size:12.5px">
                  <option value="staff">Nhân viên</option>
                  <option value="manager">Quản lý (Leader)</option>
                  <option value="admin">Admin</option>
                </select>
                <select id="apTeam_${escHtml(u.id)}" class="form-control" style="width:180px;padding:6px 8px;font-size:12.5px">
                  ${teamOpts(u.team_id)}
                </select>
                <button class="btn btn-sm btn-primary" onclick="window.PHS_SB.approveFromRow('${escHtml(u.id)}','approved')">✅ Duyệt</button>
                <button class="btn btn-sm btn-danger" onclick="window.PHS_SB.approveFromRow('${escHtml(u.id)}','disabled')">⛔ Từ chối</button>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Nhân sự &amp; Gmail</th>
                <th>Vai trò (3 cấp)</th>
                <th>Team phụ trách</th>
                <th>Trạng thái</th>
                <th style="text-align:right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              ${others.map(u => `
                <tr>
                  <td>
                    <div style="font-weight:700">${escHtml(u.full_name || u.email)}</div>
                    <div style="font-size:12px;color:var(--text-3)">${escHtml(u.email)}</div>
                  </td>
                  <td>
                    <select id="edRole_${escHtml(u.id)}" class="form-control" style="width:130px;padding:5px 8px;font-size:12px">
                      <option value="staff" ${u.role === 'staff' ? 'selected' : ''}>Nhân viên</option>
                      <option value="manager" ${u.role === 'manager' ? 'selected' : ''}>Quản lý</option>
                      <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                    </select>
                  </td>
                  <td>
                    <select id="edTeam_${escHtml(u.id)}" class="form-control" style="width:170px;padding:5px 8px;font-size:12px">
                      ${teamOpts(u.team_id)}
                    </select>
                  </td>
                  <td>
                    <span class="badge ${u.status === 'approved' ? 'badge-success' : 'badge-danger'}">
                      ${u.status === 'approved' ? 'Đang hoạt động' : 'Đã khóa'}
                    </span>
                  </td>
                  <td style="text-align:right;white-space:nowrap">
                    <button class="btn btn-xs btn-primary" onclick="window.PHS_SB.saveUserFromRow('${escHtml(u.id)}','${escHtml(u.status)}')">Lưu</button>
                    ${u.email !== 'hunghoangphs@gmail.com' ? `
                      <button class="btn btn-xs" onclick="window.PHS_SB.saveUserFromRow('${escHtml(u.id)}','${u.status === 'approved' ? 'disabled' : 'approved'}')">
                        ${u.status === 'approved' ? 'Khóa' : 'Mở khóa'}
                      </button>` : ''}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div style="padding:12px 16px;border-top:1px solid var(--border);background:var(--surface-2)">
          <div style="font-weight:700;font-size:13px;margin-bottom:6px">🏢 Danh sách Team Trang Trần (${teams.length}) · Ngưỡng mẫu cần Quản lý duyệt:</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${teams.map(t => `<span class="badge badge-neutral" style="font-size:12px;padding:5px 10px">${escHtml(t.name)} (<code>${escHtml(t.code)}</code> · Giới hạn <b>${t.sample_weekly_limit || 3} mẫu/tuần/KOC</b>)</span>`).join('')}
          </div>
        </div>
      </div>`;
  }

  /* --------------------------------------------------------------------------
     9. PUBLIC API & INITIALIZATION
     -------------------------------------------------------------------------- */
  function parseUrlHash() {
    const h = window.location.hash || '';
    if (!h) return;
    // Detect Supabase recovery / email confirmation callback hash
    if (h.includes('access_token=') && h.includes('type=recovery')) {
      const params = new URLSearchParams(h.replace(/^#/, ''));
      const at = params.get('access_token');
      if (at) {
        recoveryTokens = { access_token: at, refresh_token: params.get('refresh_token') || '' };
      }
    }
    // Optional magic config link #sb=base64({"url":"...","anonKey":"..."})
    if (h.startsWith('#sb=')) {
      try {
        const decoded = JSON.parse(atob(decodeURIComponent(h.slice(4))));
        if (decoded && decoded.url && decoded.anonKey) {
          saveConfig(decoded.url, decoded.anonKey);
          history.replaceState(null, '', window.location.pathname + window.location.search);
          toast('✅ Đã tự động kết nối máy chủ Supabase PHS GROUP!', 'success');
        }
      } catch (_) {}
    }
  }

  async function init() {
    parseUrlHash();
    if (!isConfigured()) return;
    renderAuthOverlay(false);
    const token = await getValidAccessToken();
    if (token) {
      try {
        const prof = await fetchMyProfile();
        if (prof && prof.status === 'approved') {
          syncLegacySessionFromProfile(prof);
          renderAuthOverlay(false);
          await pullAllFromSupabase(true);
          startRealtimePolling();
        } else {
          renderAuthOverlay(true);
        }
      } catch (e) {
        console.warn('[PHS-SB] init profile check:', e.message);
        renderAuthOverlay(true);
      }
    } else {
      renderAuthOverlay(true);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isConfigured() && RBAC.isApproved()) {
        pullAllFromSupabase(true);
      }
    });
    window.addEventListener('online', () => {
      if (isConfigured() && RBAC.isApproved()) pullAllFromSupabase(true);
    });
  }

  window.PHS_RBAC = RBAC;
  window.PHS_SB = {
    init,
    searchTikTokProducts: (query, pageToken) => sbFetch('/functions/v1/tiktok-product-search', {
      method: 'POST',
      body: { query, pageToken }
    }),
    isConfigured,
    getConfig,
    saveConfig,
    signIn,
    signUp,
    signOut,
    sendPasswordReset,
    completePasswordReset,
    fetchMyProfile,
    pullAllFromSupabase,
    async dismissTrackingNotice(id) {
      if (!isValidUuid(id)) throw new Error('Thông báo không hợp lệ.');
      const rows = await sbFetch('/rest/v1/notifications?id=eq.' + id + '&category=eq.tracking_17track&select=id', {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { is_read: true }
      });
      if (!rows?.length) throw new Error('Không cập nhật được thông báo.');
    },
    getLastSyncAt: () => lastSyncAt,
    hasPendingChanges: () => hasPendingPush || Boolean(pushInFlight),
    schedulePush,
    pushChangesToSupabase,
    upsertTable,
    writeAuditLog,
    renderAuthOverlay,
    renderAdminSupabasePanel,
    setAuthTab: (t) => { authTab = t; renderAuthOverlay(true); },
    recheckApproval: async () => {
      try {
        const prof = await fetchMyProfile();
        if (prof && prof.status === 'approved') {
          syncLegacySessionFromProfile(prof);
          renderAuthOverlay(false);
          await pullAllFromSupabase(false);
          startRealtimePolling();
          toast('🎉 Tài khoản đã được Admin duyệt! Chào mừng bạn đến với Trang Trần.', 'success');
        } else {
          toast('Tài khoản vẫn đang chờ Admin duyệt. Vui lòng thử lại sau nhé!', 'warning');
        }
      } catch (e) { toast('Lỗi kiểm tra trạng thái: ' + e.message, 'danger'); }
    },
    handleLoginSubmit: async (e) => {
      e.preventDefault();
      const f = e.target;
      const btn = document.getElementById('sbLoginBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Đang đăng nhập...'; }
      try {
        const prof = await signIn(f.email.value, f.password.value);
        if (prof && prof.status === 'approved') {
          renderAuthOverlay(false);
          await pullAllFromSupabase(true);
          startRealtimePolling();
          toast(`Xin chào ${prof.full_name || prof.email} (${RBAC.roleLabel(prof.role)})!`, 'success');
        } else {
          renderAuthOverlay(true);
        }
      } catch (err) {
        setAuthAlert(err.message, 'danger');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🔐 Đăng nhập Trang Trần'; }
      }
    },
    handleSignupSubmit: async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.password.value !== f.password2.value) {
        setAuthAlert('Mật khẩu nhập lại không khớp.', 'danger');
        return;
      }
      const btn = document.getElementById('sbSignupBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Đang tạo tài khoản...'; }
      try {
        const res = await signUp(f.email.value, f.password.value, f.full_name.value);
        if (res.needsEmailConfirm) {
          setAuthAlert(`✅ Đã gửi email xác nhận tới ${res.email}. Vui lòng mở Gmail bấm link xác nhận rồi quay lại Đăng nhập!`, 'success');
        } else if (res.profile && res.profile.status === 'approved') {
          renderAuthOverlay(false);
          await pullAllFromSupabase(true);
          startRealtimePolling();
          toast('🎉 Đăng ký & kích hoạt Admin Trang Trần thành công!', 'success');
        } else {
          renderAuthOverlay(true);
        }
      } catch (err) {
        setAuthAlert(err.message, 'danger');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '✨ Đăng ký bằng Gmail'; }
      }
    },
    handleForgotSubmit: async (e) => {
      e.preventDefault();
      const f = e.target;
      const btn = document.getElementById('sbForgotBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Đang gửi email...'; }
      try {
        await sendPasswordReset(f.email.value);
        setAuthAlert('✅ Đã gửi liên kết đặt lại mật khẩu tới Gmail của bạn. Vui lòng kiểm tra hộp thư đến (hoặc Spam).', 'success');
      } catch (err) {
        setAuthAlert(err.message, 'danger');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '📧 Gửi link đặt lại mật khẩu qua Gmail'; }
      }
    },
    handleRecoverySubmit: async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.password.value !== f.password2.value) {
        setAuthAlert('Mật khẩu nhập lại không khớp.', 'danger');
        return;
      }
      try {
        await completePasswordReset(f.password.value);
        authTab = 'login';
        renderAuthOverlay(true);
        setAuthAlert('✅ Đã đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới ngay bây giờ.', 'success');
      } catch (err) {
        setAuthAlert(err.message, 'danger');
      }
    },
    handleSetupSubmit: (e) => {
      e.preventDefault();
      const f = e.target;
      saveConfig(f.url.value, f.anonKey.value);
      authTab = 'login';
      renderAuthOverlay(true);
      setAuthAlert('✅ Đã lưu cấu hình Supabase Cloud! Hãy đăng nhập hoặc đăng ký bằng Gmail.', 'success');
    },
    approveFromRow: (uid, status) => {
      const roleEl = document.getElementById('apRole_' + uid);
      const teamEl = document.getElementById('apTeam_' + uid);
      adminApproveUser(uid, roleEl ? roleEl.value : 'staff', teamEl ? teamEl.value : null, status);
    },
    saveUserFromRow: (uid, status) => {
      const roleEl = document.getElementById('edRole_' + uid);
      const teamEl = document.getElementById('edTeam_' + uid);
      adminApproveUser(uid, roleEl ? roleEl.value : 'staff', teamEl ? teamEl.value : null, status);
    },
    openCreateTeamModal: () => {
      if (typeof window.openModal !== 'function') return;
      const body = `
        <form id="sbTeamForm" class="form-grid" onsubmit="window.PHS_SB.submitCreateTeam(event)">
          <div class="form-group full">
            <label class="form-label">Tên Team <span class="req">*</span></label>
            <input class="form-control" name="name" required placeholder="VD: Team Chăm KOC 2 — Thời trang">
          </div>
          <div class="form-group">
            <label class="form-label">Mã Team <span class="req">*</span></label>
            <input class="form-control" name="code" required placeholder="VD: PHS-T2">
          </div>
          <div class="form-group">
            <label class="form-label">Ngưỡng mẫu / tuần / KOC cần Quản lý duyệt</label>
            <input type="number" class="form-control" name="limit" value="3" min="1" max="50">
          </div>
        </form>`;
      const foot = `<button class="btn" onclick="closeModal()">Hủy</button><button type="submit" form="sbTeamForm" class="btn btn-primary">Tạo Team</button>`;
      window.openModal('Tạo Team chăm sóc KOC mới', body, foot);
    },
    submitCreateTeam: async (e) => {
      e.preventDefault();
      const f = e.target;
      await adminCreateTeam(f.name.value, f.code.value, f.limit.value);
      if (typeof window.closeModal === 'function') window.closeModal();
    },
    openSupabaseConfigModal: () => {
      if (typeof window.openModal !== 'function') return;
      const cfg = getConfig() || { url: '', anonKey: '' };
      const body = `
        <form id="sbCfgForm" class="form-grid" onsubmit="window.PHS_SB.submitConfigModal(event)">
          <div class="form-group full">
            <label class="form-label">Supabase Project URL <span class="req">*</span></label>
            <input class="form-control" name="url" required value="${escHtml(cfg.url)}" placeholder="https://xxxxxxxx.supabase.co">
          </div>
          <div class="form-group full">
            <label class="form-label">Supabase Publishable / Anon Key <span class="req">*</span></label>
            <input class="form-control" name="anonKey" required value="${escHtml(cfg.anonKey)}" placeholder="sb_publishable_... hoặc eyJhbGci...">
          </div>
          <div class="form-group full" style="font-size:12px;color:var(--text-3);line-height:1.5">
            🛡️ Chỉ nhập <b>Project URL</b> và <b>Anon/Publishable Key</b> (tuyệt đối không dán Service Role Key lên trình duyệt). Sau khi lưu, app sẽ bật màn hình Đăng nhập / Đăng ký Gmail chuẩn bảo mật Supabase.
          </div>
        </form>`;
      const foot = `
        ${cfg.url ? `<button type="button" class="btn btn-danger" style="margin-right:auto" onclick="window.PHS_SB.disconnectSupabase()">Ngắt kết nối (về bản Sheet)</button>` : ''}
        <button type="button" class="btn" onclick="closeModal()">Đóng</button>
        <button type="submit" form="sbCfgForm" class="btn btn-primary">💾 Lưu &amp; Kích hoạt</button>`;
      window.openModal('Kết nối Máy chủ Supabase (Giai đoạn 1)', body, foot);
    },
    submitConfigModal: (e) => {
      e.preventDefault();
      saveConfig(e.target.url.value, e.target.anonKey.value);
      if (typeof window.closeModal === 'function') window.closeModal();
      authTab = 'login';
      renderAuthOverlay(true);
      toast('✅ Đã lưu kết nối Supabase! Vui lòng đăng nhập bằng Gmail.', 'success');
    },
    disconnectSupabase: () => {
      saveConfig('', '');
      setStoredAuth(null);
      stopRealtimePolling();
      if (typeof window.closeModal === 'function') window.closeModal();
      if (typeof window.renderApp === 'function') window.renderApp();
      toast('Đã quay về chế độ Google Sheet Sync.', 'info');
    }
  };
})();
