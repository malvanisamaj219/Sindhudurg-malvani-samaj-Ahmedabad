const OFFICIAL_LOGO_URL = 'assets/logo.png';
    function applyOfficialLogos() {
      ['splash-official-logo', 'login-official-logo', 'header-official-logo'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.src = OFFICIAL_LOGO_URL;
      });
      const fav = document.getElementById('app-favicon');
      if (fav) fav.href = OFFICIAL_LOGO_URL;
      const appIcon = document.getElementById('app-apple-icon');
      if (appIcon) appIcon.href = OFFICIAL_LOGO_URL;
    }
    applyOfficialLogos();

    function dismissAppSplash() {
      const sp = document.getElementById('app-splash-screen');
      if (!sp || sp.classList.contains('splash-hide')) return;
      sp.classList.add('splash-hide');
      setTimeout(() => { if (sp && sp.parentNode) sp.style.display = 'none'; }, 700);
    }
    setTimeout(dismissAppSplash, 3100);

    const STORAGE_KEY = 'smm_sammelan_2027_monitor_v1';
    const DRIVE_SYNC_CONFIG_KEY = 'smm_sammelan_2027_drive_cfg_v1';
    const FB_AUTH_SESSION_KEY = 'smm_sammelan_2027_fb_auth_v1';
    const DEFAULT_FIREBASE_DB_URL = 'https://sindhudurg-mitra-mandal-trust-default-rtdb.asia-southeast1.firebasedatabase.app';
    const DEFAULT_DRIVE_SYNC_URL = DEFAULT_FIREBASE_DB_URL;
    const DEFAULT_FIREBASE_API_KEY = '';

    function getFirebaseAuthSession() {
      try {
        const raw = localStorage.getItem(FB_AUTH_SESSION_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            apiKey: (parsed.apiKey || DEFAULT_FIREBASE_API_KEY || '').trim(),
            email: (parsed.email || '').trim(),
            idToken: (parsed.idToken || '').trim(),
            refreshToken: (parsed.refreshToken || '').trim(),
            expiresAt: Number(parsed.expiresAt || 0)
          };
        }
      } catch (e) {}
      return { apiKey: DEFAULT_FIREBASE_API_KEY, email: '', idToken: '', refreshToken: '', expiresAt: 0 };
    }

    function setFirebaseAuthSession(sess) {
      try {
        localStorage.setItem(FB_AUTH_SESSION_KEY, JSON.stringify(sess || {}));
      } catch (e) {}
    }

    async function signInFirebaseEmailPassword(apiKey, email, password) {
      const cleanKey = String(apiKey || '').trim();
      const cleanEmail = String(email || '').trim();
      const cleanPass = String(password || '');
      if (!cleanKey) throw new Error('Web API Key टाका (Firebase Console > Project settings मधून मिळेल)');
      if (!cleanEmail || !cleanPass) throw new Error('Email आणि Password टाका');

      const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cleanKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password: cleanPass, returnSecureToken: true })
      });
      const data = await resp.json();
      if (!resp.ok || !data || !data.idToken) {
        throw new Error((data && data.error && data.error.message) || 'Firebase Auth साइन-इन अयशस्वी');
      }
      const expiresInSec = Number(data.expiresIn || 3600);
      const nextSess = {
        apiKey: cleanKey,
        email: data.email || cleanEmail,
        idToken: data.idToken,
        refreshToken: data.refreshToken || '',
        expiresAt: Date.now() + Math.max(60, expiresInSec - 120) * 1000
      };
      setFirebaseAuthSession(nextSess);
      return nextSess;
    }

    async function getValidFirebaseIdToken() {
      let sess = getFirebaseAuthSession();
      if (!sess.idToken) return '';
      if (sess.expiresAt && Date.now() > sess.expiresAt && sess.refreshToken && sess.apiKey) {
        try {
          const resp = await fetch(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(sess.apiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(sess.refreshToken)}`
          });
          const data = await resp.json();
          if (resp.ok && data && data.id_token) {
            const expSec = Number(data.expires_in || 3600);
            sess = {
              ...sess,
              idToken: data.id_token,
              refreshToken: data.refresh_token || sess.refreshToken,
              expiresAt: Date.now() + Math.max(60, expSec - 120) * 1000
            };
            setFirebaseAuthSession(sess);
          }
        } catch (e) {}
      }
      return sess.idToken || '';
    }

    function buildFirebaseStateUrl(baseUrl, idToken) {
      const cleanBase = normalizeFirebaseBaseUrl(baseUrl);
      const sep = '?';
      const tokenPart = idToken ? `&auth=${encodeURIComponent(idToken)}` : '';
      return `${cleanBase}/smm_sammelan_2027/state.json${sep}t=${Date.now()}${tokenPart}`;
    }
    let driveSyncInProgress = false;
    let driveAutoSyncTimer = null;

    function normalizeFirebaseBaseUrl(rawUrl) {
      return String(rawUrl || '').trim().replace(/\/+$/, '');
    }

    function isFirebaseRealtimeUrl(rawUrl) {
      const u = String(rawUrl || '').trim();
      return u.includes('firebasedatabase.app') || u.includes('firebaseio.com');
    }

    function getDriveSyncConfig() {
      const fbDefault = normalizeFirebaseBaseUrl(DEFAULT_FIREBASE_DB_URL);
      try {
        const raw = localStorage.getItem(DRIVE_SYNC_CONFIG_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          let chosen = normalizeFirebaseBaseUrl(parsed.url || fbDefault);
          if (!chosen || chosen.includes('script.google.com')) {
            chosen = fbDefault;
            try {
              localStorage.setItem(DRIVE_SYNC_CONFIG_KEY, JSON.stringify({
                url: chosen,
                autoSync: parsed.autoSync !== false,
                lastSyncedAt: ''
              }));
            } catch (writeErr) {}
          }
          return {
            url: chosen,
            autoSync: parsed.autoSync !== false,
            lastSyncedAt: parsed.lastSyncedAt || ''
          };
        }
      } catch (e) {}
      return { url: fbDefault, autoSync: true, lastSyncedAt: '' };
    }

    function setDriveSyncConfig(cfg) {
      try {
        localStorage.setItem(DRIVE_SYNC_CONFIG_KEY, JSON.stringify(cfg));
      } catch (e) {}
      updateDriveSyncButtonUI();
      refreshBackupStatusBadge();
    }

    function updateDriveSyncButtonUI() {
      const btn = document.getElementById('header-drive-sync-btn');
      if (!btn) return;
      const cfg = getDriveSyncConfig();
      if (driveSyncInProgress) {
        btn.textContent = '☁️ सिंक सुरू...';
        btn.disabled = true;
      } else if (!cfg.url) {
        btn.textContent = '☁️ Drive जोडा';
        btn.disabled = false;
      } else {
        btn.textContent = '🔥 Firebase सिंक';
        btn.disabled = false;
      }
    }

    function refreshFirebaseAuthStatusUI() {
      const sess = getFirebaseAuthSession();
      const keyEl = document.getElementById('fb-auth-apikey');
      const emailEl = document.getElementById('fb-auth-email');
      const stEl = document.getElementById('fb-auth-status');
      if (keyEl && !keyEl.value && sess.apiKey) keyEl.value = sess.apiKey;
      if (emailEl && !emailEl.value && sess.email) emailEl.value = sess.email;
      if (stEl) {
        if (sess.idToken && sess.email) {
          stEl.textContent = `Auth स्थिती: ✔ ${sess.email} म्हणून साइन-इन आहे`;
          stEl.className = 'text-[11px] text-emerald-700 font-semibold';
        } else {
          stEl.textContent = 'Auth स्थिती: साइन-इन नाही (सध्या टोकनशिवाय सिंक)';
          stEl.className = 'text-[11px] text-gray-600';
        }
      }
    }

    async function handleFirebaseModalSignIn() {
      const apiKey = (document.getElementById('fb-auth-apikey').value || '').trim();
      const email = (document.getElementById('fb-auth-email').value || '').trim();
      const pass = document.getElementById('fb-auth-pass').value || '';
      const errEl = document.getElementById('drive-sync-error');
      errEl.classList.add('hidden');
      try {
        showToast('🔐 Firebase Auth साइन-इन सुरू आहे...');
        await signInFirebaseEmailPassword(apiKey, email, pass);
        refreshFirebaseAuthStatusUI();
        showToast('✔ Firebase Auth साइन-इन यशस्वी!');
      } catch (e) {
        errEl.textContent = e && e.message ? e.message : 'Auth साइन-इन अयशस्वी';
        errEl.classList.remove('hidden');
      }
    }

    function handleFirebaseModalSignOut() {
      const prev = getFirebaseAuthSession();
      setFirebaseAuthSession({ apiKey: prev.apiKey || '', email: '', idToken: '', refreshToken: '', expiresAt: 0 });
      refreshFirebaseAuthStatusUI();
      showToast('Firebase Auth मधून Sign Out केले.');
    }

    function openDriveSyncModal() {
      const cfg = getDriveSyncConfig();
      document.getElementById('drive-url-input').value = cfg.url || '';
      document.getElementById('drive-autosync-chk').checked = cfg.autoSync !== false;
      refreshFirebaseAuthStatusUI();
      const metaEl = document.getElementById('drive-sync-meta');
      metaEl.textContent = cfg.lastSyncedAt
        ? `शेवटचे यशस्वी सिंक: ${cfg.lastSyncedAt}`
        : 'शेवटचे सिंक: अद्याप झालेले नाही';
      const errEl = document.getElementById('drive-sync-error');
      errEl.textContent = '';
      errEl.classList.add('hidden');
      const modal = document.getElementById('drive-sync-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeDriveSyncModal() {
      const modal = document.getElementById('drive-sync-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function saveDriveSyncConfig() {
      const url = (document.getElementById('drive-url-input').value || '').trim();
      const autoSync = !!document.getElementById('drive-autosync-chk').checked;
      const errEl = document.getElementById('drive-sync-error');
      errEl.classList.add('hidden');

      const cleanUrl = normalizeFirebaseBaseUrl(url);
      if (!cleanUrl || (!cleanUrl.startsWith('https://script.google.com/') && !isFirebaseRealtimeUrl(cleanUrl))) {
        errEl.textContent = 'कृपया वैध Firebase Realtime Database URL किंवा Apps Script Web App URL टाका.';
        errEl.classList.remove('hidden');
        return;
      }
      const prev = getDriveSyncConfig();
      setDriveSyncConfig({ url: cleanUrl, autoSync, lastSyncedAt: prev.lastSyncedAt });
      closeDriveSyncModal();
      syncWithGoogleDrive(false);
    }

    function handleHeaderDriveSyncClick() {
      const cfg = getDriveSyncConfig();
      if (!cfg.url) {
        openDriveSyncModal();
        return;
      }
      syncWithGoogleDrive(false);
    }

    function markDeleted(id) {
      if (!id) return;
      if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
      if (!state.deletedIds.includes(id)) {
        state.deletedIds.push(id);
      }
    }

    function getDeletedSet(extraIds) {
      const set = new Set(Array.isArray(state.deletedIds) ? state.deletedIds : []);
      if (Array.isArray(extraIds)) {
        extraIds.forEach(id => { if (id) set.add(id); });
      }
      return set;
    }

    function recordUsedNumbersFromState() {
      if (!Array.isArray(state.usedReceiptNos)) state.usedReceiptNos = [];
      if (!Array.isArray(state.usedPassCodes)) state.usedPassCodes = [];
      const recSet = new Set(state.usedReceiptNos.map(x => String(x || '').trim().toUpperCase()).filter(Boolean));
      const passSet = new Set(state.usedPassCodes.map(x => String(x || '').trim().toUpperCase()).filter(Boolean));

      (state.registrations.vargani || []).forEach(v => {
        if (v && v.receiptNo) recSet.add(String(v.receiptNo).trim().toUpperCase());
        if (v && Array.isArray(v.passCodes)) {
          v.passCodes.forEach(c => { if (c) passSet.add(String(c).trim().toUpperCase()); });
        }
      });
      (state.registrations.donations || []).forEach(d => {
        if (d && d.receiptNo) recSet.add(String(d.receiptNo).trim().toUpperCase());
      });

      state.usedReceiptNos = Array.from(recSet);
      state.usedPassCodes = Array.from(passSet);
    }

    function getAllUsedReceiptSet(excludeRecordId = null) {
      const set = new Set();
      if (!excludeRecordId && Array.isArray(state.usedReceiptNos)) {
        state.usedReceiptNos.forEach(r => { if (r) set.add(String(r).trim().toUpperCase()); });
      }
      (state.registrations.vargani || []).forEach(v => {
        if (v && v.id !== excludeRecordId && v.receiptNo) {
          set.add(String(v.receiptNo).trim().toUpperCase());
        }
      });
      (state.registrations.donations || []).forEach(d => {
        if (d && d.id !== excludeRecordId && d.receiptNo) {
          set.add(String(d.receiptNo).trim().toUpperCase());
        }
      });
      return set;
    }

    function getAllUsedPassSet() {
      const set = new Set();
      if (Array.isArray(state.usedPassCodes)) {
        state.usedPassCodes.forEach(c => { if (c) set.add(String(c).trim().toUpperCase()); });
      }
      (state.registrations.vargani || []).forEach(v => {
        if (v && Array.isArray(v.passCodes)) {
          v.passCodes.forEach(c => { if (c) set.add(String(c).trim().toUpperCase()); });
        }
      });
      return set;
    }

    function isReceiptNoTaken(receiptNo, excludeRecordId = null) {
      const norm = String(receiptNo || '').trim().toUpperCase();
      if (!norm) return false;
      return getAllUsedReceiptSet(excludeRecordId).has(norm);
    }

    function getNextVarganiReceiptNo(extraTakenSet = null) {
      const sam = typeof getActiveSammelan === 'function' ? getActiveSammelan() : null;
      const prefix = (sam && sam.varganiPrefix) ? sam.varganiPrefix : 'SMM-2027-';
      const prefixUpper = prefix.toUpperCase();
      const used = getAllUsedReceiptSet(null);
      if (extraTakenSet) extraTakenSet.forEach(x => used.add(x));
      let maxNum = 0;
      used.forEach(code => {
        if (code.startsWith(prefixUpper)) {
          const m = code.match(/(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (n > maxNum) maxNum = n;
          }
        }
      });
      (state.registrations.vargani || []).forEach(v => {
        const raw = String(v && v.receiptNo || '').trim().toUpperCase();
        if (raw.startsWith(prefixUpper)) {
          const m = raw.match(/(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (n > maxNum) maxNum = n;
          }
        }
      });
      let candidateNum = maxNum + 1;
      let candidate = `${prefix}${String(candidateNum).padStart(3, '0')}`;
      while (used.has(candidate.toUpperCase())) {
        candidateNum++;
        candidate = `${prefix}${String(candidateNum).padStart(3, '0')}`;
      }
      return candidate;
    }

    function getNextDonationReceiptNo(extraTakenSet = null) {
      const sam = typeof getActiveSammelan === 'function' ? getActiveSammelan() : null;
      const prefix = (sam && sam.donationPrefix) ? sam.donationPrefix : 'DON-2027-';
      const prefixUpper = prefix.toUpperCase();
      const used = getAllUsedReceiptSet(null);
      if (extraTakenSet) extraTakenSet.forEach(x => used.add(x));
      let maxNum = 0;
      used.forEach(code => {
        if (code.startsWith(prefixUpper)) {
          const m = code.match(/(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (n > maxNum) maxNum = n;
          }
        }
      });
      (state.registrations.donations || []).forEach(d => {
        const raw = String(d && d.receiptNo || '').trim().toUpperCase();
        if (raw.startsWith(prefixUpper)) {
          const m = raw.match(/(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (n > maxNum) maxNum = n;
          }
        }
      });
      let candidateNum = maxNum + 1;
      let candidate = `${prefix}${String(candidateNum).padStart(3, '0')}`;
      while (used.has(candidate.toUpperCase())) {
        candidateNum++;
        candidate = `${prefix}${String(candidateNum).padStart(3, '0')}`;
      }
      return candidate;
    }

    function getNextPassCode(extraTakenSet = null) {
      const sam = typeof getActiveSammelan === 'function' ? getActiveSammelan() : null;
      const prefix = (sam && sam.passPrefix) ? sam.passPrefix : 'HK-SMM-2027-';
      const prefixUpper = prefix.toUpperCase();
      const used = getAllUsedPassSet();
      if (extraTakenSet) extraTakenSet.forEach(x => used.add(x));
      let maxNum = 0;
      used.forEach(code => {
        if (String(code || '').toUpperCase().startsWith(prefixUpper)) {
          const m = String(code || '').match(/(\d+)$/);
          if (m) {
            const n = parseInt(m[1], 10);
            if (n > maxNum) maxNum = n;
          }
        }
      });
      let candidateNum = maxNum + 1;
      let candidate = `${prefix}${String(candidateNum).padStart(4, '0')}`;
      while (used.has(candidate.toUpperCase())) {
        candidateNum++;
        candidate = `${prefix}${String(candidateNum).padStart(4, '0')}`;
      }
      return candidate;
    }

    function resolveDuplicateNumbersInState() {
      let changed = false;

      const vList = state.registrations.vargani || [];
      const vOrder = vList.map((item, idx) => ({ item, idx })).sort((a, b) => {
        const ta = Number(a.item.createdAt) || 0;
        const tb = Number(b.item.createdAt) || 0;
        if (ta !== tb) return ta - tb;
        return String(a.item.id || '').localeCompare(String(b.item.id || ''));
      });
      const activeReceipts = new Set();
      vOrder.forEach(({ item }) => {
        if (!item) return;
        const raw = String(item.receiptNo || '').trim();
        const norm = raw.toUpperCase();
        if (!raw || activeReceipts.has(norm)) {
          const fresh = getNextVarganiReceiptNo(activeReceipts);
          item.receiptNo = fresh;
          item.updatedAt = Date.now();
          activeReceipts.add(fresh.toUpperCase());
          changed = true;
        } else {
          activeReceipts.add(norm);
        }
      });

      const dList = state.registrations.donations || [];
      const dOrder = dList.map((item, idx) => ({ item, idx })).sort((a, b) => {
        const ta = Number(a.item.createdAt) || 0;
        const tb = Number(b.item.createdAt) || 0;
        if (ta !== tb) return ta - tb;
        return String(a.item.id || '').localeCompare(String(b.item.id || ''));
      });
      dOrder.forEach(({ item }) => {
        if (!item) return;
        const raw = String(item.receiptNo || '').trim();
        const norm = raw.toUpperCase();
        if (!raw || activeReceipts.has(norm)) {
          const fresh = getNextDonationReceiptNo(activeReceipts);
          item.receiptNo = fresh;
          item.updatedAt = Date.now();
          activeReceipts.add(fresh.toUpperCase());
          changed = true;
        } else {
          activeReceipts.add(norm);
        }
      });

      const activePasses = new Set();
      vOrder.forEach(({ item }) => {
        if (!item) return;
        const parts = getVarganiParts(item);
        if (!Array.isArray(item.passCodes)) item.passCodes = [];
        for (let i = 0; i < parts.totalPasses; i++) {
          const rawCode = String(item.passCodes[i] || '').trim();
          const normCode = rawCode.toUpperCase();
          if (!rawCode || activePasses.has(normCode)) {
            const freshPass = getNextPassCode(activePasses);
            item.passCodes[i] = freshPass;
            if (item.laniClaims && item.laniClaims[String(i + 1)]) {
              item.laniClaims[String(i + 1)].passCode = freshPass;
            }
            item.updatedAt = Date.now();
            activePasses.add(freshPass.toUpperCase());
            changed = true;
          } else {
            activePasses.add(normCode);
          }
        }
      });

      recordUsedNumbersFromState();
      return changed;
    }

    async function fetchLatestFromDriveBeforeCreate() {
      const cfg = getDriveSyncConfig();
      if (!cfg.url || driveSyncInProgress) return;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        if (isFirebaseRealtimeUrl(cfg.url)) {
          const idToken = await getValidFirebaseIdToken();
          const fbRes = await fetch(buildFirebaseStateUrl(cfg.url, idToken), { cache: 'no-store', signal: controller.signal });
          clearTimeout(timer);
          if (!fbRes.ok) return;
          const fbData = await fbRes.json();
          if (fbData && typeof fbData === 'object') {
            applyMergedDriveState(fbData);
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
          }
        } else {
          const res = await fetch(cfg.url + '?action=get&t=' + Date.now(), { signal: controller.signal });
          clearTimeout(timer);
          const json = await res.json();
          if (json && json.ok && json.data) {
            applyMergedDriveState(json.data);
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
          }
        }
      } catch (e) {}
    }

    function mergeById(remoteArr, localArr, deletedSet) {
      const del = deletedSet || new Set();
      const map = new Map();
      (Array.isArray(remoteArr) ? remoteArr : []).forEach(item => {
        if (item && item.id && !del.has(item.id)) map.set(item.id, item);
      });
      (Array.isArray(localArr) ? localArr : []).forEach(item => {
        if (item && item.id && !del.has(item.id)) {
          const existing = map.get(item.id);
          if (!existing) {
            map.set(item.id, item);
          } else {
            const remTs = Number(existing.updatedAt) || 0;
            const locTs = Number(item.updatedAt) || 0;
            map.set(item.id, remTs > locTs ? existing : item);
          }
        }
      });
      return Array.from(map.values());
    }

    function filterOutDeleted(arr, deletedSet) {
      if (!Array.isArray(arr)) return [];
      return arr.filter(item => item && (!item.id || !deletedSet.has(item.id)));
    }

    function applyMergedDriveState(remoteData) {
      if (!remoteData || typeof remoteData !== 'object') return;
      const def = getDefaultState();
      const curPage = state.currentPage;
      const curTab = state.regSubTab;
      const deletedSet = getDeletedSet(remoteData.deletedIds);
      const mergedDeletedIds = Array.from(deletedSet);

      const mergedTasks = filterOutDeleted(
        Array.isArray(remoteData.tasks) && remoteData.tasks.length ? mergeById(remoteData.tasks, state.tasks, deletedSet) : state.tasks,
        deletedSet
      );
      const mergedCommittees = filterOutDeleted(
        Array.isArray(remoteData.committees) && remoteData.committees.length ? mergeById(remoteData.committees, state.committees, deletedSet) : state.committees,
        deletedSet
      );
      const mergedRunSheet = filterOutDeleted(
        Array.isArray(remoteData.runSheet) && remoteData.runSheet.length ? mergeById(remoteData.runSheet, state.runSheet, deletedSet) : state.runSheet,
        deletedSet
      );
      const remoteBudget = remoteData.budget || {};
      const localBudget = state.budget || def.budget;
      const mergedExpenses = filterOutDeleted(
        Array.isArray(remoteBudget.expenses) && remoteBudget.expenses.length
          ? mergeById(remoteBudget.expenses, localBudget.expenses, deletedSet)
          : localBudget.expenses,
        deletedSet
      );

      const remCuTs = Number(remoteData.culturalMaxEntriesUpdatedAt) || 0;
      const locCuTs = Number(state.culturalMaxEntriesUpdatedAt) || 0;
      const mergedCulturalMax = remCuTs > locCuTs && Number(remoteData.culturalMaxEntries) >= 1
        ? Math.floor(Number(remoteData.culturalMaxEntries))
        : (Number(state.culturalMaxEntries) >= 1 ? Math.floor(Number(state.culturalMaxEntries)) : (Number(remoteData.culturalMaxEntries) >= 1 ? Math.floor(Number(remoteData.culturalMaxEntries)) : DEFAULT_CULTURAL_MAX_ENTRIES));
      const mergedCulturalMaxTs = Math.max(remCuTs, locCuTs);

      state = {
        culturalMaxEntries: mergedCulturalMax,
        culturalMaxEntriesUpdatedAt: mergedCulturalMaxTs,
        ...def,
        ...remoteData,
        currentPage: curPage,
        regSubTab: curTab,
        filters: state.filters || def.filters,
        deletedIds: mergedDeletedIds,
        usedReceiptNos: Array.from(new Set([...(state.usedReceiptNos || []), ...(remoteData.usedReceiptNos || [])])),
        usedPassCodes: Array.from(new Set([...(state.usedPassCodes || []), ...(remoteData.usedPassCodes || [])])),
        securityPins: (() => {
          const locP = state.securityPins || def.securityPins;
          const remP = remoteData.securityPins || def.securityPins;
          const pickRole = (pinKey, tsKey) => {
            const locTs = Number(locP[tsKey] ?? locP.updatedAt) || 0;
            const remTs = Number(remP[tsKey] ?? remP.updatedAt) || 0;
            if (remTs > locTs && remP[pinKey]) return { pin: String(remP[pinKey]).trim(), ts: remTs };
            if (locP[pinKey]) return { pin: String(locP[pinKey]).trim(), ts: locTs };
            return { pin: String(remP[pinKey] || def.securityPins[pinKey]).trim(), ts: Math.max(locTs, remTs) };
          };
          const a = pickRole('adminPin', 'adminUpdatedAt');
          const kh = pickRole('khajindarPin', 'khajindarUpdatedAt');
          const kr = pickRole('karyakartaPin', 'karyakartaUpdatedAt');
          return {
            adminPin: a.pin,
            khajindarPin: kh.pin,
            karyakartaPin: kr.pin,
            adminUpdatedAt: a.ts,
            khajindarUpdatedAt: kh.ts,
            karyakartaUpdatedAt: kr.ts,
            updatedAt: Math.max(a.ts, kh.ts, kr.ts, Number(locP.updatedAt) || 0, Number(remP.updatedAt) || 0)
          };
        })(),
        orgLeadership: (() => {
          const out = { ...def.orgLeadership };
          const rem = remoteData.orgLeadership || {};
          const loc = state.orgLeadership || {};
          Object.keys(def.orgLeadership).forEach(k => {
            if (rem[k] && String(rem[k]).trim() !== '') out[k] = rem[k];
            if (loc[k] && String(loc[k]).trim() !== '') out[k] = loc[k];
          });
          return out;
        })(),
        committees: mergedCommittees,
        tasks: mergedTasks,
        runSheet: mergedRunSheet,
        registrations: {
          vargani: mergeById(remoteData.registrations && remoteData.registrations.vargani, state.registrations.vargani, deletedSet),
          donations: mergeById(remoteData.registrations && remoteData.registrations.donations, state.registrations.donations, deletedSet),
          students: mergeById(remoteData.registrations && remoteData.registrations.students, state.registrations.students, deletedSet),
          cultural: mergeById(remoteData.registrations && remoteData.registrations.cultural, state.registrations.cultural, deletedSet),
          sweetDonors: mergeById(remoteData.registrations && remoteData.registrations.sweetDonors, state.registrations.sweetDonors, deletedSet),
          seniorCitizens: mergeById(remoteData.registrations && remoteData.registrations.seniorCitizens, state.registrations.seniorCitizens, deletedSet)
        },
        karyakartas: mergeById(remoteData.karyakartas, state.karyakartas, deletedSet),
        memberAccounts: mergeById(remoteData.memberAccounts, state.memberAccounts, deletedSet),
        memberProfiles: mergeById(remoteData.memberProfiles, state.memberProfiles, deletedSet),
        committeeContacts: mergeById(remoteData.committeeContacts, state.committeeContacts, deletedSet),
        honouredSeniorKeys: { ...(remoteData.honouredSeniorKeys || {}), ...(state.honouredSeniorKeys || {}) },
        karyakartaDeposits: mergeById(remoteData.karyakartaDeposits, state.karyakartaDeposits, deletedSet),
        pendingPaymentRequests: mergeById(remoteData.pendingPaymentRequests, state.pendingPaymentRequests, deletedSet),
        escalations: mergeById(remoteData.escalations, state.escalations, deletedSet),
        budget: {
          ...def.budget,
          ...remoteBudget,
          ...localBudget,
          expenses: mergedExpenses
        },
        postEventReview: { ...def.postEventReview, ...(remoteData.postEventReview || {}), ...(state.postEventReview || {}) }
      };
      resolveDuplicateNumbersInState();
      ensureAllPassCodes();
    }

    let lastUserTypingTs = 0;
    document.addEventListener('input', () => { lastUserTypingTs = Date.now(); }, true);
    document.addEventListener('change', () => { lastUserTypingTs = Date.now(); }, true);

    function isUserActivelyEditing() {
      if (Date.now() - lastUserTypingTs < 10000) return true;
      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag)) return true;
      const loginEl = document.getElementById('login-screen');
      if (loginEl && !loginEl.classList.contains('hidden')) return true;
      const modalIds = [
        'edit-record-modal', 'role-modal', 'reset-auth-modal',
        'drive-sync-modal', 'pin-manager-modal', 'receipt-modal',
        'haldi-pass-modal', 'print-options-modal', 'custom-modal',
        'new-sammelan-modal', 'trust-profile-modal', 'pro-doc-modal'
      ];
      for (const id of modalIds) {
        const el = document.getElementById(id);
        if (el && !el.classList.contains('hidden')) return true;
      }
      if (typeof varganiFormOpen !== 'undefined' && varganiFormOpen) return true;
      if (typeof newMemberFormOpen !== 'undefined' && newMemberFormOpen) return true;
      if (typeof regMemberEditMode !== 'undefined' && regMemberEditMode) return true;
      if (typeof coreLeadershipEditOpen !== 'undefined' && coreLeadershipEditOpen) return true;
      if (typeof laniCameraActive !== 'undefined' && laniCameraActive) return true;
      if (typeof momFormOpen !== 'undefined' && momFormOpen) return true;
      if (typeof generalTxFormOpen !== 'undefined' && generalTxFormOpen) return true;
      if (typeof bankLedgerFormOpen !== 'undefined' && bankLedgerFormOpen) return true;
      if (typeof assetFormOpen !== 'undefined' && assetFormOpen) return true;
      const pageInputs = document.querySelectorAll('#page-container input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), #page-container textarea');
      for (const el of pageInputs) {
        if (el.offsetParent === null) continue;
        const id = el.id || '';
        if (id.includes('search') || id.includes('filter')) continue;
        if (String(el.value || '').trim() !== '') return true;
      }
      return false;
    }

    function getStateFingerprint() {
      return JSON.stringify({
        tasks: state.tasks,
        committees: state.committees,
        runSheet: state.runSheet,
        registrations: state.registrations,
        karyakartas: state.karyakartas,
        memberAccounts: state.memberAccounts,
        memberProfiles: state.memberProfiles,
        karyakartaDeposits: state.karyakartaDeposits,
        pendingPaymentRequests: state.pendingPaymentRequests,
        escalations: state.escalations,
        budget: state.budget,
        orgLeadership: state.orgLeadership,
        sammelans: state.sammelans,
        activeSammelanId: state.activeSammelanId,
        deletedIds: state.deletedIds
      });
    }

    async function syncWithFirebaseRealtime(cfg, isSilent) {
      const baseUrl = normalizeFirebaseBaseUrl(cfg.url);
      const idToken = await getValidFirebaseIdToken();
      const getEndpoint = buildFirebaseStateUrl(baseUrl, idToken);
      const putEndpoint = `${baseUrl}/smm_sammelan_2027/state.json${idToken ? `?auth=${encodeURIComponent(idToken)}` : ''}`;
      if (!isSilent) showToast('🔥 Firebase Realtime Database वर सिंक सुरू आहे...');

      const prevFingerprint = getStateFingerprint();

      try {
        const getRes = await fetch(getEndpoint, { cache: 'no-store' });
        if (getRes.ok) {
          const remoteState = await getRes.json();
          if (remoteState && typeof remoteState === 'object') {
            applyMergedDriveState(remoteState);
          }
        }
      } catch (getErr) {}

      ensureMultiSammelanState(state);
      const payload = {
        ...state,
        _lastSyncedAt: new Date().toISOString(),
        _lastSender: userSession.name || userSession.role || 'User'
      };

      const putRes = await fetch(putEndpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json;charset=utf-8' },
        body: JSON.stringify(payload)
      });

      if (!putRes.ok) throw new Error(`Firebase HTTP ${putRes.status}`);

      const savedRemote = await putRes.json();
      if (savedRemote && typeof savedRemote === 'object') {
        applyMergedDriveState(savedRemote);
      }

      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}

      const nextFingerprint = getStateFingerprint();
      const dataActuallyChanged = prevFingerprint !== nextFingerprint;
      if (!isSilent || (dataActuallyChanged && !isUserActivelyEditing())) {
        renderAll();
      }

      const nowStr = new Date().toLocaleString('mr-IN', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
      });
      setDriveSyncConfig({ ...cfg, url: baseUrl, lastSyncedAt: nowStr });
      if (!isSilent) showToast('✔ Firebase Realtime Database सिंक यशस्वी!');
    }

    async function syncWithGoogleDrive(isSilent = false) {
      const cfg = getDriveSyncConfig();
      if (!cfg.url || driveSyncInProgress) return;

      driveSyncInProgress = true;
      updateDriveSyncButtonUI();

      try {
        if (isFirebaseRealtimeUrl(cfg.url)) {
          await syncWithFirebaseRealtime(cfg, isSilent);
          return;
        }
        if (!isSilent) showToast('☁️ Google Drive वर सिंक सुरू आहे...');
        try {
          const preRes = await fetch(cfg.url + '?action=get&t=' + Date.now());
          const preJson = await preRes.json();
          if (preJson && preJson.ok && preJson.data) applyMergedDriveState(preJson.data);
        } catch (preErr) {}

        ensureMultiSammelanState(state);
        const res = await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'sync',
            sender: userSession.name || userSession.role || 'User',
            data: state
          })
        });

        const json = await res.json();
        if (!json || !json.ok) throw new Error((json && json.error) || 'Sync failed');

        if (json.data) {
          const prevFingerprint = getStateFingerprint();
          applyMergedDriveState(json.data);
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
          const nextFingerprint = getStateFingerprint();
          if (!isSilent || (prevFingerprint !== nextFingerprint && !isUserActivelyEditing())) renderAll();
        }

        const nowStr = new Date().toLocaleString('mr-IN', {
          day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
        });
        setDriveSyncConfig({ ...cfg, lastSyncedAt: nowStr });
        if (!isSilent) showToast('✔ Google Drive सिंक यशस्वी');
      } catch (err) {
        console.error('Sync error:', err);
        if (!isFirebaseRealtimeUrl(cfg.url)) {
          try {
            await fetch(cfg.url, {
              method: 'POST',
              mode: 'no-cors',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify({
                action: 'sync',
                sender: userSession.name || userSession.role || 'User',
                data: state
              })
            });
            const nowStr = new Date().toLocaleString('mr-IN', {
              day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
            });
            setDriveSyncConfig({ ...cfg, lastSyncedAt: nowStr });
            if (!isSilent) showToast('✔ Google Drive सिंक पाठवले (no-cors)');
          } catch (fallbackErr) {
            if (!isSilent) showToast('सिंक अयशस्वी: ' + (err && err.message ? err.message : 'URL व इंटरनेट तपासा'), true);
          }
        } else {
          if (!isSilent) showToast('Firebase सिंक अयशस्वी: ' + (err && err.message ? err.message : 'Database Rules व इंटरनेट तपासा'), true);
        }
      } finally {
        driveSyncInProgress = false;
        updateDriveSyncButtonUI();
      }
    }

    async function pullFromGoogleDriveOnly() {
      const rawUrl = (document.getElementById('drive-url-input').value || '').trim();
      const cleanUrl = normalizeFirebaseBaseUrl(rawUrl);
      const errEl = document.getElementById('drive-sync-error');
      errEl.classList.add('hidden');
      if (!cleanUrl || (!cleanUrl.startsWith('https://script.google.com/') && !isFirebaseRealtimeUrl(cleanUrl))) {
        errEl.textContent = 'कृपया आधी वैध Firebase Realtime Database URL किंवा Web App URL टाका.';
        errEl.classList.remove('hidden');
        return;
      }

      driveSyncInProgress = true;
      updateDriveSyncButtonUI();
      showToast('🔥 क्लाउड डेटाबेसमधून ताजा डेटा आणत आहे...');
      try {
        if (isFirebaseRealtimeUrl(cleanUrl)) {
          const idToken = await getValidFirebaseIdToken();
          const fbRes = await fetch(buildFirebaseStateUrl(cleanUrl, idToken), { cache: 'no-store' });
          if (!fbRes.ok) throw new Error(`HTTP ${fbRes.status}`);
          const fbData = await fbRes.json();
          if (fbData && typeof fbData === 'object') {
            applyMergedDriveState(fbData);
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
            renderAll();
          }
        } else {
          const res = await fetch(cleanUrl + '?action=get&t=' + Date.now());
          const json = await res.json();
          if (!json || !json.ok) throw new Error((json && json.error) || 'Load failed');
          if (json.data) {
            applyMergedDriveState(json.data);
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
            renderAll();
          }
        }
        const nowStr = new Date().toLocaleString('mr-IN', {
          day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
        });
        setDriveSyncConfig({ url: cleanUrl, autoSync: !!document.getElementById('drive-autosync-chk').checked, lastSyncedAt: nowStr });
        closeDriveSyncModal();
        showToast('✔ क्लाउडमधून सर्व डेटा लोड व मर्ज झाला!');
      } catch (err) {
        console.error('Pull error:', err);
        errEl.textContent = 'डेटा लोड करताना अडचण आली — Firebase Database Rules व URL तपासा.';
        errEl.classList.remove('hidden');
      } finally {
        driveSyncInProgress = false;
        updateDriveSyncButtonUI();
      }
    }

    function scheduleAutoDriveSync() {
      const cfg = getDriveSyncConfig();
      if (!cfg.url || !cfg.autoSync) return;
      clearTimeout(driveAutoSyncTimer);
      driveAutoSyncTimer = setTimeout(() => {
        if (!driveSyncInProgress) syncWithGoogleDrive(true);
      }, 5000);
    }

    (function initBackgroundDriveSync() {
      const cfg = getDriveSyncConfig();
      if (!cfg.url) return;
      setTimeout(() => {
        if (!driveSyncInProgress && !isUserActivelyEditing()) syncWithGoogleDrive(true);
      }, 4000);
      setInterval(() => {
        if (!document.hidden && !driveSyncInProgress && !isUserActivelyEditing()) {
          syncWithGoogleDrive(true);
        }
      }, 45000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !driveSyncInProgress && !isUserActivelyEditing()) {
          const c = getDriveSyncConfig();
          if (c.url && c.autoSync) syncWithGoogleDrive(true);
        }
      });
    })();

    // ... [बाकीचे सर्व functions तुमच्या मूळ app.js प्रमाणे कायम ठेवले आहेत] ...

    function isPaymentRequestForMe(req) {
      if (!req || req.status !== 'pending_confirmation') return false;
      if (isKhajindarOrAdmin()) return true;
      const myMob = normMobile10(userSession.mobile);
      const myName = String(userSession.name || '').trim().toLowerCase();
      const recMob = normMobile10(req.receiverMobile);
      const recName = String(req.receiverName || '').trim().toLowerCase();
      if (!recMob && !recName) return true;
      return (myMob && recMob && myMob === recMob) || (myName && recName && myName === recName);
    }

    function getPendingMemberAccountsCount() {
      const list = Array.isArray(state.memberAccounts) ? state.memberAccounts : [];
      const pendingSignups = list.filter(m => m && m.status === 'pending' && isMemberAccountInMyArea(m)).length;
      const pendingFees = list.filter(m => m && isFeeConfirmationForMe(m)).length;
      const pendingPayReqs = (Array.isArray(state.pendingPaymentRequests) ? state.pendingPaymentRequests : [])
        .filter(r => r && r.status === 'pending_confirmation' && isPaymentRequestForMe(r)).length;
      return pendingSignups + pendingFees + pendingPayReqs;
    }

    function buildMemberPaymentRequestWhatsAppMsg(req) {
      const isDon = req.kind === 'donation';
      const kindLabel = isDon ? '🎁 देणगी (Dengi)' : '🧾 वर्गणी (Vargani)';
      const lines = [
        `🙏 नमस्कार *${req.receiverName || 'कार्यकर्ता'}*,`,
        `*सिंधुदुर्ग मित्र मंडळ ट्रस्ट (अहमदाबाद)* — नवीन *${kindLabel}* Confirmation विनंती आली आहे.`,
        `━━━━━━━━━━━━━━━━`,
        `👤 सदस्य/देणगीदार: *${req.name || '-'}*`,
        `📱 मोबाईल: ${req.mobile || '-'}`,
        `💰 रक्कम: *${formatINR(req.amount)}*`,
        `💳 माध्यम: *${req.mode || 'Cash'}*`,
        req.refNo ? `🔖 Ref / UTR: ${req.refNo}` : '',
        !isDon ? `👨‍👩‍👧‍👦 कुटुंब: ${req.familyCount || 1} • पास: ${1 + (Number(req.extraHaldiPasses) || 0)}` : '',
        isDon && req.purpose ? `🎯 हेतु: ${req.purpose}` : '',
        `━━━━━━━━━━━━━━━━`,
        `कृपया पोर्टलवर *Confirm & Generate Receipt* करून पावती तयार करा.`
      ].filter(Boolean);
      return lines.join('\n');
    }

    function openPendingPaymentWaAlert(reqId) {
      const req = (state.pendingPaymentRequests || []).find(r => r && r.id === reqId);
      if (!req) return;
      openMemberWhatsAppMessage(req.receiverMobile || '', buildMemberPaymentRequestWhatsAppMsg(req));
    }

    function renderPendingPaymentRequestsPanel() {
      if (!canVerifyMembers()) return '';
      const allReqs = Array.isArray(state.pendingPaymentRequests) ? state.pendingPaymentRequests : [];
      const pending = allReqs.filter(r => isPaymentRequestForMe(r));
      if (!pending.length) {
        return `
          <div class="p-3 rounded-lg bg-emerald-50/70 border border-emerald-300 text-xs text-gray-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="font-bold text-emerald-950">🧾 वर्गणी / देणगी Payment Confirmation:</span>
              <span class="text-gray-600 ml-1">सध्या कोणतीही प्रलंबित पेमेंट विनंती नाही.</span>
            </div>
            <span class="px-2 py-0.5 rounded-full bg-white border border-emerald-300 text-[11px] text-emerald-800 font-bold">Pending: 0</span>
          </div>
        `;
      }

      return `
        <div class="p-3 rounded-lg bg-emerald-50 border border-emerald-300 space-y-2">
          <div class="text-xs font-bold text-emerald-950">🧾 सदस्य वर्गणी / देणगी Payment Confirmation विनंत्या (${pending.length})</div>
          <p class="text-[11px] text-emerald-900/85">कार्यकर्त्यांनी <strong>Confirm &amp; Generate Receipt</strong> दाबल्यावरच वर्गणी/देणगी मुख्य हिशेबात सेव्ह होईल व अधिकृत पावती तयार होईल.</p>
          <div class="grid grid-cols-1 gap-2">
            ${pending.map(r => {
              const kindLabel = r.kind === 'donation' ? '🎁 देणगी (Donation)' : '🧾 वर्गणी (Vargani)';
              return `
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-lg bg-white border border-emerald-200 text-xs">
                  <div class="min-w-0">
                    <div class="font-bold text-navy text-sm">${kindLabel} — ${esc(r.name)} • <span class="text-emerald-700">${formatINR(r.amount)}</span></div>
                    <div class="text-[11px] text-gray-600 mt-0.5">
                      📱 ${esc(r.mobile || '-')}
                      • माध्यम: <strong>${esc(r.mode || 'Cash')}</strong>
                      ${r.refNo ? ` • Ref: ${esc(r.refNo)}` : ''}
                      • Receiver: <strong>${esc(r.receiverName || '-')}</strong>
                      ${r.kind === 'donation' && r.purpose ? ` • हेतु: ${esc(r.purpose)}` : ''}
                      ${r.kind !== 'donation' ? ` • कुटुंब: ${r.familyCount || 1} • पास: ${1 + (Number(r.extraHaldiPasses) || 0)}` : ''}
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button type="button" onclick="confirmMemberPaymentRequest('${esc(r.id)}')"
                      class="px-3 py-1.5 text-[11px] font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition">
                      ✔ Confirm &amp; Generate Receipt
                    </button>
                    <button type="button" onclick="openPendingPaymentWaAlert('${esc(r.id)}')"
                      class="px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100 transition">
                      💬 WA Alert
                    </button>
                    <button type="button" onclick="rejectMemberPaymentRequest('${esc(r.id)}')"
                      class="px-2.5 py-1.5 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition">
                      ✕ Reject
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    async function submitMemberPaymentRequest(kind) {
      const isDon = kind === 'donation';
      const sam = typeof getActiveSammelan === 'function' ? getActiveSammelan() : null;
      if (sam && sam.status === 'completed') {
        showToast('हे संमेलन पूर्ण झाले आहे (Completed). नवीन नोंदणी बंद आहे.', true);
        return;
      }

      const recRaw = (document.getElementById(isDon ? 'md-receiver' : 'mv-receiver')?.value || '').trim();
      if (!recRaw) {
        showToast('कृपया पेमेंट स्वीकारणाऱ्या कार्यकर्त्याचे नाव (Receiver) निवडा.', true);
        return;
      }
      const [recName, recMob] = recRaw.split('||');
      const mode = (document.getElementById(isDon ? 'md-mode' : 'mv-mode')?.value || 'Cash').trim();
      const refNo = (document.getElementById(isDon ? 'md-ref' : 'mv-ref')?.value || '').trim();
      const loginMob = normMobile10(userSession.mobile);

      await fetchLatestFromDriveBeforeCreate();
      if (!Array.isArray(state.pendingPaymentRequests)) state.pendingPaymentRequests = [];

      const nowTs = Date.now();
      const dateStr = new Date().toLocaleDateString('mr-IN');
      let createdReq = null;

      if (!isDon) {
        const name = (document.getElementById('mv-name')?.value || userSession.name || '').trim();
        const mobile = normMobile10(document.getElementById('mv-mobile')?.value || loginMob);
        const area = (document.getElementById('mv-area')?.value || '').trim();
        const familyCount = Math.max(1, parseInt(document.getElementById('mv-family-count')?.value, 10) || 1);
        const extraPasses = Math.max(0, parseInt(document.getElementById('mv-extra-passes')?.value, 10) || 0);
        if (!name) { showToast('कृपया सदस्याचे पूर्ण नाव टाका.', true); return; }
        if (!mobile || mobile.length !== 10) { showToast('कृपया वैध १० अंकी मोबाईल नंबर टाका.', true); return; }

        const varganiAmount = 500;
        const haldiAmount = extraPasses * EXTRA_HALDI_PASS_RATE;
        const totalAmount = varganiAmount + haldiAmount;

        createdReq = {
          id: uid('MPAY'),
          kind: 'vargani',
          status: 'pending_confirmation',
          name,
          mobile,
          area,
          familyCount,
          varganiAmount,
          extraHaldiPasses: extraPasses,
          haldiAmount,
          amount: totalAmount,
          mode,
          refNo,
          receiverName: (recName || '').trim(),
          receiverMobile: normMobile10(recMob || ''),
          submittedByMobile: loginMob,
          date: dateStr,
          createdAt: nowTs,
          updatedAt: nowTs
        };
        state.pendingPaymentRequests.push(createdReq);
        saveState();
        renderAll();
        if (normMobile10(createdReq.receiverMobile).length === 10) {
          openMemberWhatsAppMessage(createdReq.receiverMobile, buildMemberPaymentRequestWhatsAppMsg(createdReq));
        }
        showToast(`✔ ${formatINR(totalAmount)} वर्गणी विनंती '${recName}' यांच्याकडे Confirmation साठी पाठवली!`);
      } else {
        const name = (document.getElementById('md-name')?.value || userSession.name || '').trim();
        const mobile = normMobile10(document.getElementById('md-mobile')?.value || loginMob);
        const amount = Number(document.getElementById('md-amount')?.value) || 0;
        const purpose = (document.getElementById('md-purpose')?.value || 'सामान्य देणगी').trim();
        const pan = (document.getElementById('md-pan')?.value || '').trim().toUpperCase();
        if (!name) { showToast('कृपया देणगीदाराचे पूर्ण नाव टाका.', true); return; }
        if (amount <= 0) { showToast('कृपया योग्य देणगी रक्कम (₹) टाका.', true); return; }

        createdReq = {
          id: uid('MPAY'),
          kind: 'donation',
          status: 'pending_confirmation',
          name,
          mobile,
          amount,
          purpose,
          pan,
          mode,
          refNo,
          receiverName: (recName || '').trim(),
          receiverMobile: normMobile10(recMob || ''),
          submittedByMobile: loginMob,
          date: dateStr,
          createdAt: nowTs,
          updatedAt: nowTs
        };
        state.pendingPaymentRequests.push(createdReq);
        saveState();
        renderAll();
        if (normMobile10(createdReq.receiverMobile).length === 10) {
          openMemberWhatsAppMessage(createdReq.receiverMobile, buildMemberPaymentRequestWhatsAppMsg(createdReq));
        }
        showToast(`✔ ${formatINR(amount)} देणगी विनंती '${recName}' यांच्याकडे Confirmation साठी पाठवली!`);
      }
    }
