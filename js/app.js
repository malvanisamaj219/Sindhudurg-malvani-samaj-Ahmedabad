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
    // Firebase Realtime Database URL (Singapore - asia-southeast1)
    const DEFAULT_FIREBASE_DB_URL = 'https://sindhudurg-mitra-mandal-trust-default-rtdb.asia-southeast1.firebasedatabase.app';
    const DEFAULT_DRIVE_SYNC_URL = DEFAULT_FIREBASE_DB_URL;
    // Optional: Project Web API Key from Firebase Console > Project settings > General (if using Firebase Auth)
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
          // Automatically migrate any old Apps Script URL cached in browser localStorage to Firebase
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
      // For new records (excludeRecordId === null), also respect historical usedReceiptNos so deleted numbers are never reused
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

    // Automatically resolves any duplicate receipt numbers or pass codes if 2 karyakartas added offline simultaneously
    function resolveDuplicateNumbersInState() {
      let changed = false;

      // 1. Deduplicate Vargani receipt numbers (oldest createdAt keeps its number, newer gets next unique number)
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

      // 2. Deduplicate Donation receipt numbers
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

      // 3. Deduplicate & backfill Haldi Kunku pass codes across all Vargani records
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
      } catch (e) {
        // Offline or timeout: proceed safely with local sequence + auto-dedup on next sync
      }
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
      // User typed within last 10 seconds
      if (Date.now() - lastUserTypingTs < 10000) return true;

      const activeTag = document.activeElement ? document.activeElement.tagName : '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag)) return true;

      // Login screen visible -> never re-render app shell mid-login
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

      // Check ANY visible input/textarea inside #page-container that has unsaved typed text (excluding search/filter boxes)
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

      // Step 1: Pull latest remote data from Firebase and deep-merge with local state
      try {
        const getRes = await fetch(getEndpoint, { cache: 'no-store' });
        if (getRes.ok) {
          const remoteState = await getRes.json();
          if (remoteState && typeof remoteState === 'object') {
            applyMergedDriveState(remoteState);
          }
        }
      } catch (getErr) {
        // Proceed with local merged state if initial read encounters transient error
      }

      // Step 2: Sync nested arrays into sammelans[] and push merged state to Firebase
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

      if (!putRes.ok) {
        throw new Error(`Firebase HTTP ${putRes.status}`);
      }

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
          if (preJson && preJson.ok && preJson.data) {
            applyMergedDriveState(preJson.data);
          }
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
        if (!json || !json.ok) {
          throw new Error((json && json.error) || 'Sync failed');
        }

        if (json.data) {
          const prevFingerprint = getStateFingerprint();
          applyMergedDriveState(json.data);
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
          const nextFingerprint = getStateFingerprint();
          if (!isSilent || (prevFingerprint !== nextFingerprint && !isUserActivelyEditing())) {
            renderAll();
          }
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
      // कोणताही बदल सेव्ह झाल्यानंतर ५ सेकंदांनी (5000ms) आपोआप Google Drive वर सिंक होईल
      driveAutoSyncTimer = setTimeout(() => {
        if (!driveSyncInProgress) syncWithGoogleDrive(true);
      }, 5000);
    }

    // Automatic background sync on startup, tab focus & periodic interval (every 45 seconds)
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
    const AUDIO_DB_NAME = 'smm_sammelan_2027_audio_db';
    const AUDIO_STORE_NAME = 'cultural_songs';
    let currentAudioEl = null;
    let currentPlayingCulturalId = null;

    function openAudioDB() {
      return new Promise((resolve, reject) => {
        if (!window.indexedDB) return reject(new Error('IndexedDB not supported'));
        const req = indexedDB.open(AUDIO_DB_NAME, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(AUDIO_STORE_NAME)) {
            db.createObjectStore(AUDIO_STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }

    async function saveSongBlob(culturalId, file) {
      const db = await openAudioDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(AUDIO_STORE_NAME, 'readwrite');
        tx.objectStore(AUDIO_STORE_NAME).put({ blob: file, name: file.name, type: file.type }, culturalId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    async function getSongBlob(culturalId) {
      const db = await openAudioDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(AUDIO_STORE_NAME, 'readonly');
        const req = tx.objectStore(AUDIO_STORE_NAME).get(culturalId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    }

    async function deleteSongBlob(culturalId) {
      try {
        const db = await openAudioDB();
        return new Promise((resolve) => {
          const tx = db.transaction(AUDIO_STORE_NAME, 'readwrite');
          tx.objectStore(AUDIO_STORE_NAME).delete(culturalId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch (e) {}
    }

    async function togglePlayCulturalSong(culturalId) {
      if (currentAudioEl && currentPlayingCulturalId === culturalId) {
        currentAudioEl.pause();
        currentAudioEl = null;
        currentPlayingCulturalId = null;
        renderAll();
        return;
      }
      if (currentAudioEl) {
        currentAudioEl.pause();
        currentAudioEl = null;
        currentPlayingCulturalId = null;
      }
      try {
        const data = await getSongBlob(culturalId);
        if (!data || !data.blob) {
          showToast('गाण्याची फाईल सापडली नाही — कृपया पुन्हा अपलोड करा', true);
          return;
        }
        const url = URL.createObjectURL(data.blob);
        const audio = new Audio(url);
        currentAudioEl = audio;
        currentPlayingCulturalId = culturalId;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          if (currentPlayingCulturalId === culturalId) {
            currentAudioEl = null;
            currentPlayingCulturalId = null;
            renderAll();
          }
        };
        await audio.play();
        renderAll();
      } catch (err) {
        console.error(err);
        showToast('गाणे प्ले करताना अडचण आली', true);
      }
    }

    async function downloadCulturalSong(culturalId) {
      try {
        const data = await getSongBlob(culturalId);
        if (!data || !data.blob) {
          showToast('गाण्याची फाईल सापडली नाही', true);
          return;
        }
        triggerBlobDownload(data.blob, data.name || 'dance_song.mp3');
        showToast('गाण्याची फाईल डाउनलोड झाली');
      } catch (err) {
        showToast('फाईल डाउनलोड करताना अडचण आली', true);
      }
    }

    function toggleCulturalDanceFields(typeVal, wrapperId) {
      const el = document.getElementById(wrapperId);
      if (!el) return;
      if (typeVal === 'नृत्य') {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    }
    const DEFAULT_ADMIN_PIN = 'SMM2027';       // <-- डिफॉल्ट अध्यक्ष / Admin PIN
    const DEFAULT_KHAJINDAR_PIN = 'KHJ2027';   // <-- डिफॉल्ट खजिनदार (Treasurer) PIN
    const DEFAULT_KARYAKARTA_PIN = 'KRK2027';  // <-- डिफॉल्ट सर्व कार्यकर्ता (All Karyakarta) PIN
    const MASTER_RECOVERY_KEY = 'MALVANI2027'; // <-- PIN विसरल्यास Master Recovery Code
    const SESSION_ROLE_KEY = 'smm_2027_active_role_v1';

    function getAdminPin() {
      const p = state && state.securityPins && state.securityPins.adminPin;
      return String(p || DEFAULT_ADMIN_PIN).trim();
    }

    function getKhajindarPin() {
      const p = state && state.securityPins && state.securityPins.khajindarPin;
      return String(p || DEFAULT_KHAJINDAR_PIN).trim();
    }

    function getKaryakartaPin() {
      const p = state && state.securityPins && state.securityPins.karyakartaPin;
      return String(p || DEFAULT_KARYAKARTA_PIN).trim();
    }

    function toggleInputVisibility(inputId, btnEl) {
      const inp = document.getElementById(inputId);
      if (!inp) return;
      if (inp.type === 'password') {
        inp.type = 'text';
        if (btnEl) btnEl.textContent = '🙈';
      } else {
        inp.type = 'password';
        if (btnEl) btnEl.textContent = '👁️';
      }
    }

    let pinManagerMode = 'change';

    function openPinManagerModal(defaultTarget = 'admin') {
      const targetSel = document.getElementById('pm-target-role');
      if (targetSel) {
        targetSel.value = ['khajindar', 'karyakarta'].includes(defaultTarget) ? defaultTarget : 'admin';
      }
      ['pm-current-pin', 'pm-recovery-code', 'pm-new-pin', 'pm-confirm-pin'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.value = ''; el.type = 'password'; }
      });
      const errEl = document.getElementById('pm-error-msg');
      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }

      switchPinManagerMode('change');
      updatePinManagerRoleHint();
      const modal = document.getElementById('pin-manager-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closePinManagerModal() {
      const modal = document.getElementById('pin-manager-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function switchPinManagerMode(mode) {
      pinManagerMode = mode;
      const tabChange = document.getElementById('pm-tab-change');
      const tabForgot = document.getElementById('pm-tab-forgot');
      const curWrap = document.getElementById('pm-current-wrap');
      const recWrap = document.getElementById('pm-recovery-wrap');
      const defBtn = document.getElementById('pm-reset-default-btn');
      const errEl = document.getElementById('pm-error-msg');
      if (errEl) errEl.classList.add('hidden');

      if (mode === 'change') {
        tabChange.className = 'py-1.5 px-2.5 rounded-md font-semibold bg-navy text-white transition';
        tabForgot.className = 'py-1.5 px-2.5 rounded-md font-medium text-gray-700 hover:text-navy transition';
        curWrap.classList.remove('hidden');
        recWrap.classList.add('hidden');
        if (defBtn) defBtn.classList.add('hidden');
      } else {
        tabForgot.className = 'py-1.5 px-2.5 rounded-md font-semibold bg-navy text-white transition';
        tabChange.className = 'py-1.5 px-2.5 rounded-md font-medium text-gray-700 hover:text-navy transition';
        curWrap.classList.add('hidden');
        recWrap.classList.remove('hidden');
        if (defBtn) defBtn.classList.remove('hidden');
      }
    }

    function updatePinManagerRoleHint() {
      const target = document.getElementById('pm-target-role').value;
      const hint = document.getElementById('pm-current-hint');
      if (!hint) return;
      if (target === 'khajindar') {
        hint.textContent = 'सध्याचा खजिनदार PIN किंवा अध्यक्ष (Admin) PIN टाकून खजिनदार व २ सहाय्यकांसाठी समान नवीन PIN सेट करा.';
      } else if (target === 'karyakarta') {
        hint.textContent = 'सध्याचा कार्यकर्ता PIN किंवा अध्यक्ष (Admin) PIN टाकून सर्व कार्यकर्त्यांसाठी समान नवीन PIN सेट करा.';
      } else {
        hint.textContent = 'सध्याचा अध्यक्ष / Admin PIN टाकून नवीन Admin PIN सेट करा.';
      }
    }

    async function saveUpdatedPin() {
      const target = document.getElementById('pm-target-role').value;
      const newPin = (document.getElementById('pm-new-pin').value || '').trim();
      const confirmPin = (document.getElementById('pm-confirm-pin').value || '').trim();
      const errEl = document.getElementById('pm-error-msg');
      errEl.classList.add('hidden');

      // Fetch latest Drive pins first so verification is against the latest PIN
      await fetchLatestFromDriveBeforeCreate();

      if (pinManagerMode === 'change') {
        const curPin = (document.getElementById('pm-current-pin').value || '').trim();
        if (!curPin) {
          errEl.textContent = 'कृपया सध्याचा (जुना) PIN टाका.';
          errEl.classList.remove('hidden');
          return;
        }
        let validCur = false;
        if (target === 'admin') validCur = (curPin === getAdminPin());
        else if (target === 'khajindar') validCur = (curPin === getKhajindarPin() || curPin === getAdminPin());
        else if (target === 'karyakarta') validCur = (curPin === getKaryakartaPin() || curPin === getAdminPin());

        if (!validCur) {
          errEl.textContent = 'चुकीचा सध्याचा PIN! जुना PIN बरोबर टाका किंवा "PIN विसरलात?" टॅब वापरा.';
          errEl.classList.remove('hidden');
          return;
        }
      } else {
        const recCode = (document.getElementById('pm-recovery-code').value || '').trim().toUpperCase();
        if (recCode !== MASTER_RECOVERY_KEY) {
          errEl.textContent = 'चुकीचा Master Recovery Code! कृपया अधिकृत रिकव्हरी कोड टाका.';
          errEl.classList.remove('hidden');
          return;
        }
      }

      if (newPin.length < 4) {
        errEl.textContent = 'नवीन PIN किमान ४ अक्षरे किंवा अंकांचा असावा.';
        errEl.classList.remove('hidden');
        return;
      }
      if (newPin !== confirmPin) {
        errEl.textContent = 'नवीन PIN आणि Confirm PIN जुळत नाहीत!';
        errEl.classList.remove('hidden');
        return;
      }

      const nowPinTs = Date.now();
      if (!state.securityPins) {
        state.securityPins = {
          adminPin: DEFAULT_ADMIN_PIN, khajindarPin: DEFAULT_KHAJINDAR_PIN, karyakartaPin: DEFAULT_KARYAKARTA_PIN,
          adminUpdatedAt: 0, khajindarUpdatedAt: 0, karyakartaUpdatedAt: 0, updatedAt: 0
        };
      }
      if (target === 'admin') {
        state.securityPins.adminPin = newPin;
        state.securityPins.adminUpdatedAt = nowPinTs;
      } else if (target === 'khajindar') {
        state.securityPins.khajindarPin = newPin;
        state.securityPins.khajindarUpdatedAt = nowPinTs;
      } else {
        state.securityPins.karyakartaPin = newPin;
        state.securityPins.karyakartaUpdatedAt = nowPinTs;
      }
      state.securityPins.updatedAt = nowPinTs;

      saveState();
      closePinManagerModal();
      const labelMsg = target === 'admin'
        ? '✔ अध्यक्ष / Admin PIN यशस्वीरित्या बदलला! Drive वर सिंक होत आहे...'
        : target === 'khajindar'
          ? '✔ खजिनदार PIN यशस्वीरित्या बदलला! Drive वर सिंक होत आहे...'
          : '✔ सर्व कार्यकर्त्यांचा समान PIN यशस्वीरित्या बदलला! Drive वर सिंक होत आहे...';
      showToast(labelMsg);
      syncWithGoogleDrive(false);
    }

    async function resetPinToFactoryDefault() {
      const target = document.getElementById('pm-target-role').value;
      const errEl = document.getElementById('pm-error-msg');
      errEl.classList.add('hidden');

      const recCode = (document.getElementById('pm-recovery-code').value || '').trim().toUpperCase();
      if (recCode !== MASTER_RECOVERY_KEY) {
        errEl.textContent = 'Default PIN वर रीसेट करण्यासाठी आधी वर Master Recovery Code टाका.';
        errEl.classList.remove('hidden');
        return;
      }

      const nowResetTs = Date.now();
      if (!state.securityPins) {
        state.securityPins = {
          adminPin: DEFAULT_ADMIN_PIN, khajindarPin: DEFAULT_KHAJINDAR_PIN, karyakartaPin: DEFAULT_KARYAKARTA_PIN,
          adminUpdatedAt: 0, khajindarUpdatedAt: 0, karyakartaUpdatedAt: 0, updatedAt: 0
        };
      }
      if (target === 'admin') {
        state.securityPins.adminPin = DEFAULT_ADMIN_PIN;
        state.securityPins.adminUpdatedAt = nowResetTs;
      } else if (target === 'khajindar') {
        state.securityPins.khajindarPin = DEFAULT_KHAJINDAR_PIN;
        state.securityPins.khajindarUpdatedAt = nowResetTs;
      } else {
        state.securityPins.karyakartaPin = DEFAULT_KARYAKARTA_PIN;
        state.securityPins.karyakartaUpdatedAt = nowResetTs;
      }
      state.securityPins.updatedAt = nowResetTs;

      saveState();
      closePinManagerModal();
      const resetMsg = target === 'admin'
        ? `✔ अध्यक्ष PIN डिफॉल्ट (${DEFAULT_ADMIN_PIN}) वर रीसेट झाला!`
        : target === 'khajindar'
          ? `✔ खजिनदार PIN डिफॉल्ट (${DEFAULT_KHAJINDAR_PIN}) वर रीसेट झाला!`
          : `✔ सर्व कार्यकर्त्यांचा PIN डिफॉल्ट (${DEFAULT_KARYAKARTA_PIN}) वर रीसेट झाला!`;
      showToast(resetMsg);
      syncWithGoogleDrive(false);
    }

    let userSession = loadUserSession();
    let selectedLoginRole = 'member';
    let loginAuthMode = 'login'; // 'login' | 'signup'

    function loadUserSession() {
      try {
        const raw = localStorage.getItem(SESSION_ROLE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.loggedIn && ['member', 'karyakarta', 'khajindar', 'admin'].includes(parsed.role)) {
            return { loggedIn: true, role: parsed.role, name: String(parsed.name || ''), mobile: String(parsed.mobile || '') };
          }
        }
      } catch (e) {}
      return { loggedIn: false, role: 'member', name: '', mobile: '' };
    }

    function saveUserSession() {
      try {
        localStorage.setItem(SESSION_ROLE_KEY, JSON.stringify(userSession));
      } catch (e) {}
    }

    function isAdminRole() { return userSession.role === 'admin'; }
    function isKhajindarOrAdmin() { return userSession.role === 'khajindar' || userSession.role === 'admin'; }
    function isKhajindarRole() { return userSession.role === 'khajindar'; }
    function isKaryakartaRole() { return userSession.role === 'karyakarta'; }
    function isMemberRole() { return userSession.role === 'member'; }
    function canVerifyMembers() { return isKaryakartaRole() || isKhajindarOrAdmin(); }
    const DEFAULT_AREA_OPTIONS = ['पालडी', 'मेघाणीनगर', 'कृष्णनगर', 'बापूनगर', 'वस्त्राल', 'नरोडा', 'मणिनगर', 'घाटलोडिया', 'नवरंगपुरा', 'अस्लाली', 'इतर'];

    function getAvailableSignupAreas() {
      const set = new Map();
      const add = (raw) => {
        const clean = String(raw || '').trim();
        if (!clean) return;
        if (!set.has(clean.toLowerCase())) set.set(clean.toLowerCase(), clean);
      };
      (Array.isArray(state.karyakartas) ? state.karyakartas : []).forEach(k => add(k && k.area));
      DEFAULT_AREA_OPTIONS.forEach(a => add(a));
      return Array.from(set.values());
    }

    function refreshSignupAreaDropdown() {
      const sel = document.getElementById('login-signup-area');
      if (!sel) return;
      const prev = sel.value;
      const areas = getAvailableSignupAreas();
      sel.innerHTML = `<option value="">-- विभाग / एरिया निवडा --</option>` +
        areas.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
      if (prev && areas.includes(prev)) sel.value = prev;
    }

    function getCurrentKaryakartaRecord() {
      if (!isKaryakartaRole()) return null;
      const myMob = normMobile10(userSession.mobile);
      const myName = String(userSession.name || '').trim().toLowerCase();
      return (Array.isArray(state.karyakartas) ? state.karyakartas : []).find(k => {
        if (!k) return false;
        const km = normMobile10(k.mobile);
        const kn = String(k.name || '').trim().toLowerCase();
        return (myMob && km && myMob === km) || (myName && kn && myName === kn);
      }) || null;
    }

    function isMemberAccountInMyArea(acc) {
      if (!acc) return false;
      if (isKhajindarOrAdmin()) return true;
      const myRec = getCurrentKaryakartaRecord();
      const myArea = String((myRec && myRec.area) || '').trim().toLowerCase();
      if (!myArea) return true; // If karyakarta has no area set, show all
      const memArea = String(acc.area || '').trim().toLowerCase();
      if (!memArea) return true; // Legacy accounts with no area
      return myArea === memArea;
    }

    function isFeeConfirmationForMe(acc) {
      if (!acc || acc.feeStatus !== 'pending_confirmation') return false;
      if (isKhajindarOrAdmin()) return true;
      const myMob = normMobile10(userSession.mobile);
      const myName = String(userSession.name || '').trim().toLowerCase();
      const recMob = normMobile10(acc.feeReceiverMobile);
      const recName = String(acc.feeReceiverName || '').trim().toLowerCase();
      if (myMob && recMob && myMob === recMob) return true;
      if (myName && recName && myName === recName) return true;
      return false;
    }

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
        .filter(r => r && r.status === 'pending_confirmation').length;
      return pendingSignups + pendingFees + pendingPayReqs;
    }

    function normMobile10(val) {
      const d = String(val || '').replace(/\D/g, '');
      return d.length > 10 ? d.slice(-10) : d;
    }

    function getTreeLeadershipEntries() {
      const org = getOrgLeadership();
      return [
        { slot: 'अध्यक्ष (President)', name: org.presidentName, mobile: org.presidentMobile, group: 'admin' },
        { slot: 'उपाध्यक्ष (Vice President)', name: org.vicePresidentName, mobile: org.vicePresidentMobile, group: 'admin' },
        { slot: 'सेक्रेटरी (Secretary)', name: org.secretaryName, mobile: org.secretaryMobile, group: 'admin' },
        { slot: 'सह सेक्रेटरी (Joint Secretary)', name: org.jointSecretaryName, mobile: org.jointSecretaryMobile, group: 'admin' },
        { slot: 'खजानची / खजिनदार (Treasurer)', name: org.treasurerName, mobile: org.treasurerMobile, group: 'khajindar' },
        { slot: 'सह खजानची (Joint Treasurer)', name: org.jointTreasurerName, mobile: org.jointTreasurerMobile, group: 'khajindar' }
      ];
    }

    function findMatchingTreeLeader(rawMobile, allowedGroup) {
      const m10 = normMobile10(rawMobile);
      if (!m10 || m10.length < 10) return null;
      const matched = getTreeLeadershipEntries().find(item => {
        if (item.group !== allowedGroup) return false;
        const itemMob = normMobile10(item.mobile);
        return itemMob && itemMob.length === 10 && itemMob === m10;
      });
      if (matched) return matched;
      // Fallback to default official leadership numbers so empty Drive/localStorage fields never lock out Admin/Khajanchi
      const def = getDefaultState().orgLeadership;
      const defEntries = [
        { slot: 'अध्यक्ष (President)', name: def.presidentName, mobile: def.presidentMobile, group: 'admin' },
        { slot: 'उपाध्यक्ष (Vice President)', name: def.vicePresidentName, mobile: def.vicePresidentMobile, group: 'admin' },
        { slot: 'सेक्रेटरी (Secretary)', name: def.secretaryName, mobile: def.secretaryMobile, group: 'admin' },
        { slot: 'सह सेक्रेटरी (Joint Secretary)', name: def.jointSecretaryName, mobile: def.jointSecretaryMobile, group: 'admin' },
        { slot: 'खजानची / खजिनदार (Treasurer)', name: def.treasurerName, mobile: def.treasurerMobile, group: 'khajindar' },
        { slot: 'सह खजानची (Joint Treasurer)', name: def.jointTreasurerName, mobile: def.jointTreasurerMobile, group: 'khajindar' }
      ];
      return defEntries.find(item => item.group === allowedGroup && normMobile10(item.mobile) === m10) || null;
    }

    function approveKaryakartaAccount(accId) {
      if (!isAdminRole()) return;
      if (!Array.isArray(state.karyakartas)) state.karyakartas = [];
      const acc = state.karyakartas.find(k => k.id === accId);
      if (!acc) return;
      acc.status = 'approved';
      acc.approvedAt = new Date().toLocaleDateString('mr-IN');
      acc.updatedAt = Date.now();
      saveState();
      renderAll();
      showToast(`✔ कार्यकर्ता '${acc.name}' यांचे खाते मान्य (Approved) केले गेले!`);
    }

    function rejectOrDeleteKaryakartaAccount(accId) {
      if (!isAdminRole()) return;
      openConfirmModal('कार्यकर्ता खाते काढायचे का?', 'हे कार्यकर्ता खाते काढले/नाकारले जाईल आणि या व्यक्तीला लॉगिन करता येणार नाही.', () => {
        markDeleted(accId);
        state.karyakartas = (state.karyakartas || []).filter(k => k.id !== accId);
        saveState();
        renderAll();
        showToast('कार्यकर्ता खाते काढले गेले');
      });
    }

    function addAdminKaryakarta() {
      if (!isAdminRole()) {
        showToast('फक्त अध्यक्ष / सेक्रेटरी / उपाध्यक्ष / सह सेक्रेटरी कार्यकर्ता जोडू शकतात', true);
        return;
      }
      const name = requireInput('admin-krk-name', 'कार्यकर्त्याचे पूर्ण नाव');
      if (!name) return;
      const area = (document.getElementById('admin-krk-area')?.value || '').trim();
      const mobile = normMobile10(document.getElementById('admin-krk-mobile')?.value || '');

      if (!Array.isArray(state.karyakartas)) state.karyakartas = [];
      if (mobile) {
        const dupMob = state.karyakartas.find(k => normMobile10(k.mobile) === mobile);
        if (dupMob) {
          showToast(`'${mobile}' या मोबाईल नंबरचे खाते आधीच अस्तित्वात आहे`, true);
          return;
        }
      }

      state.karyakartas.push({
        id: uid('KRK'),
        name,
        area,
        mobile,
        password: getKaryakartaPin(),
        status: 'approved',
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      saveState();
      renderAll();
      showToast(`✔ कार्यकर्ता '${name}' जोडला गेला`);
    }

    function deleteKaryakartaEntry(id) {
      rejectOrDeleteKaryakartaAccount(id);
    }

    let editingKaryakartaId = null;

    function openEditKaryakartaModal(accId) {
      if (!isAdminRole()) {
        showToast('फक्त अध्यक्ष / सेक्रेटरी / उपाध्यक्ष / सह सेक्रेटरी कार्यकर्त्याची माहिती बदलू शकतात', true);
        return;
      }
      const acc = (Array.isArray(state.karyakartas) ? state.karyakartas : []).find(k => k.id === accId);
      if (!acc) return;
      editingKaryakartaId = accId;

      let modal = document.getElementById('edit-karyakarta-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'edit-karyakarta-modal';
        modal.className = 'no-print fixed inset-0 z-50 hidden items-center justify-center bg-black/50 p-3 sm:p-4';
        modal.innerHTML = `
          <div class="bg-white border border-gray-200 rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4">
            <div class="flex items-center justify-between border-b border-gray-200 pb-2.5">
              <h3 class="text-sm sm:text-base font-bold text-navy">✏️ कार्यकर्त्याची माहिती संपादित करा (Edit Karyakarta)</h3>
              <button type="button" onclick="closeEditKaryakartaModal()" class="px-2 py-1 text-xs text-gray-500 hover:text-gray-800 border border-gray-200 rounded-lg">✕</button>
            </div>
            <div class="space-y-3 text-xs">
              <div>
                <label class="block font-semibold text-gray-700 mb-1">कार्यकर्त्याचे पूर्ण नाव *</label>
                <input id="ek-name" type="text" placeholder="पूर्ण नाव" onkeydown="if(event.key==='Enter') saveEditKaryakarta()"
                  class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:border-navy" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">विभाग / एरिया (Area)</label>
                <input id="ek-area" type="text" list="ek-area-options" placeholder="उदा. पालडी, मेघाणीनगर" onkeydown="if(event.key==='Enter') saveEditKaryakarta()"
                  class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:border-navy" />
                <datalist id="ek-area-options"></datalist>
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">१० अंकी मोबाईल क्रमांक</label>
                <input id="ek-mobile" type="tel" maxlength="14" placeholder="उदा. 9876543210" onkeydown="if(event.key==='Enter') saveEditKaryakarta()"
                  class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:border-navy" />
              </div>
              <p id="ek-error" class="hidden text-xs font-semibold text-red-600"></p>
            </div>
            <div class="flex items-center justify-end gap-2 pt-2 border-t border-gray-200">
              <button type="button" onclick="closeEditKaryakartaModal()" class="px-3.5 py-2 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50">
                रद्द करा
              </button>
              <button type="button" onclick="saveEditKaryakarta()" class="px-4 py-2 text-xs font-bold text-white bg-navy rounded-lg hover:bg-navy-light">
                💾 सेव्ह करा (Save)
              </button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);
      }

      const dl = document.getElementById('ek-area-options');
      if (dl && typeof getAvailableSignupAreas === 'function') {
        dl.innerHTML = getAvailableSignupAreas().map(a => `<option value="${esc(a)}"></option>`).join('');
      }
      const errEl = document.getElementById('ek-error');
      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
      document.getElementById('ek-name').value = acc.name || '';
      document.getElementById('ek-area').value = acc.area || '';
      document.getElementById('ek-mobile').value = acc.mobile || '';

      modal.classList.remove('hidden');
      modal.classList.add('flex');
      setTimeout(() => { const el = document.getElementById('ek-name'); if (el) el.focus(); }, 50);
    }

    function closeEditKaryakartaModal() {
      const modal = document.getElementById('edit-karyakarta-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      }
      editingKaryakartaId = null;
    }

    function saveEditKaryakarta() {
      if (!isAdminRole() || !editingKaryakartaId) return;
      const errEl = document.getElementById('ek-error');
      const showErr = (msg) => {
        if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
      };
      const name = (document.getElementById('ek-name')?.value || '').trim();
      const area = (document.getElementById('ek-area')?.value || '').trim();
      const rawMob = (document.getElementById('ek-mobile')?.value || '').trim();
      const mobile = rawMob ? normMobile10(rawMob) : '';

      if (!name) { showErr('कृपया कार्यकर्त्याचे पूर्ण नाव टाका.'); return; }
      if (rawMob && mobile.length !== 10) { showErr('कृपया वैध १० अंकी मोबाईल नंबर टाका.'); return; }

      const list = Array.isArray(state.karyakartas) ? state.karyakartas : [];
      if (mobile) {
        const dup = list.find(k => k.id !== editingKaryakartaId && normMobile10(k.mobile) === mobile);
        if (dup) { showErr(`'${mobile}' हा मोबाईल नंबर आधीच '${dup.name}' यांच्याकडे नोंदणीकृत आहे.`); return; }
      }

      const acc = list.find(k => k.id === editingKaryakartaId);
      if (!acc) return;
      acc.name = name;
      acc.area = area;
      acc.mobile = mobile;
      acc.updatedAt = Date.now();
      saveState();
      closeEditKaryakartaModal();
      renderAll();
      showToast(`✔ कार्यकर्ता '${name}' यांची माहिती अपडेट झाली!`);
    }

    function generateMembershipCredentials(memberType, mobile = '') {
      const prefix = 'SMM-MEM';
      const allIds = [
        ...(state.memberAccounts || []).map(m => String(m && m.membershipId || '').trim().toUpperCase()),
        ...(state.memberProfiles || []).map(p => String(p && p.membershipId || '').trim().toUpperCase())
      ].filter(Boolean);
      const existingIds = new Set(allIds);
      let maxNum = 0;
      const re = /^SMM-MEM-(\d+)$/;
      allIds.forEach(id => {
        const match = id.match(re);
        if (match) {
          const num = parseInt(match[1], 10);
          // Ignore legacy outlier IDs (>= 1000) so serial sequence stays 0017 -> 0018
          if (!Number.isNaN(num) && num < 1000 && num > maxNum) maxNum = num;
        }
      });
      let nextNum = maxNum + 1;
      let membershipId = `${prefix}-${String(nextNum).padStart(4, '0')}`;
      while (existingIds.has(membershipId)) {
        nextNum += 1;
        membershipId = `${prefix}-${String(nextNum).padStart(4, '0')}`;
      }
      const password = normMobile10(mobile) || String(Math.floor(100000 + Math.random() * 900000));
      return { membershipId, password };
    }

    function openMemberWhatsAppMessage(mobile, message) {
      const m10 = normMobile10(mobile);
      if (!m10 || m10.length !== 10) return false;
      const url = `https://wa.me/91${m10}?text=${encodeURIComponent(message)}`;
      window.open(url, '_blank');
      return true;
    }

    function ensureApprovedMemberProfileSaved(acc) {
      if (!acc) return;
      if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];
      const mob10 = normMobile10(acc.mobile);
      const draft = acc.profileDraft || {};
      const existing = state.memberProfiles.find(p => mob10 && normMobile10(p.mobile) === mob10);
      const nowTs = Date.now();
      if (existing) {
        existing.membershipId = acc.membershipId || existing.membershipId || '';
        existing.memberType = acc.memberType || existing.memberType || 'regular';
        existing.updatedAt = nowTs;
        return;
      }
      state.memberProfiles.push({
        id: uid('MP'),
        membershipId: acc.membershipId || '',
        memberType: acc.memberType || 'regular',
        fullName: String(draft.fullName || acc.name || '').trim(),
        age: String(draft.age || '').trim(),
        gender: String(draft.gender || '').trim(),
        maritalStatus: String(draft.maritalStatus || '').trim(),
        mobile: mob10 || String(acc.mobile || '').trim(),
        taluka: String(draft.taluka || '').trim(),
        gav: String(draft.gav || '').trim(),
        address: String(draft.address || '').trim(),
        area: String(draft.area || acc.area || '').trim(),
        education: String(draft.education || '').trim(),
        occupation: String(draft.occupation || '').trim(),
        familyMembers: Array.isArray(draft.familyMembers) ? draft.familyMembers : [],
        submittedAt: new Date().toLocaleString('mr-IN'),
        createdAt: nowTs,
        updatedAt: nowTs
      });
    }

    function buildMemberApprovalWhatsAppMsg(acc) {
      const typeLabel = acc.memberType === 'new' ? 'New Member (नवीन सदस्य)' : 'Regular Member (नियमित सदस्य)';
      const feeLine = acc.memberType === 'new' && Number(acc.feeAmount || 0) > 0
        ? `तुमचे ₹${Number(acc.feeAmount || 0)} सदस्यत्व शुल्क प्राप्त झाले आहे.\n`
        : '';
      const passMob = normMobile10(acc.mobile) || acc.password || '-';
      return (
        `🙏 नमस्कार ${acc.name || 'सदस्य'},\n` +
        `*सिंधुदुर्ग मित्र मंडळ ट्रस्ट (अहमदाबाद)* मध्ये तुमची *${typeLabel}* म्हणून नोंदणी मंजूर झाली आहे.\n` +
        feeLine +
        `\n🆔 *Username (Membership ID):* ${acc.membershipId || '-'}\n` +
        `🔑 *Password (Mobile Number):* ${passMob}\n\n` +
        `आता तुम्ही पोर्टलवर *Member → 🔐 Login (Member ID)* मध्ये Username म्हणून *${acc.membershipId || '-'}* आणि Password म्हणून तुमचा मोबाईल नंबर (*${passMob}*) टाकून लॉगिन करू शकता, सर्व पर्याय वापरू शकता व स्वतःची माहिती एडिट करू शकता.`
      );
    }

    function buildNewMemberFeeRequestWhatsAppMsg(acc) {
      return (
        `🙏 नमस्कार ${acc.name || 'सदस्य'},\n` +
        `*सिंधुदुर्ग मित्र मंडळ ट्रस्ट (अहमदाबाद)* मध्ये तुमचा *New Member (नवीन सदस्य)* अर्ज प्राथमिक मंजूर झाला आहे.\n\n` +
        `कृपया सदस्यत्व शुल्क (Membership Fees) भरून पोर्टलवर *Member → 📝 नवीन नोंदणी / फी स्टेटस* मध्ये तुमचा मोबाईल नंबर (${acc.mobile || ''}) टाकून Payment Details सबमिट करा.\n` +
        `कार्यकर्त्यांनी *Payment Received* मंजूर केल्यावर तुमचा Membership ID तयार होईल आणि तुम्हाला WhatsApp वर पाठवला जाईल.`
      );
    }

    function resendMemberCredentialsWhatsApp(accId) {
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      if (acc.status === 'approved') {
        openMemberWhatsAppMessage(acc.mobile, buildMemberApprovalWhatsAppMsg(acc));
      } else if (acc.status === 'payment_pending') {
        openMemberWhatsAppMessage(acc.mobile, buildNewMemberFeeRequestWhatsAppMsg(acc));
      }
    }

    function approveMemberAccount(accId, memberType = 'regular') {
      if (!canVerifyMembers()) {
        showToast('फक्त कार्यकर्ता / खजिनदार / अध्यक्ष सदस्य अर्ज Verify करू शकतात', true);
        return;
      }
      if (!Array.isArray(state.memberAccounts)) state.memberAccounts = [];
      const acc = state.memberAccounts.find(m => m.id === accId);
      if (!acc) return;
      const mType = memberType === 'new' ? 'new' : 'regular';
      acc.memberType = mType;
      acc.approvedBy = userSession.name || userSession.role || 'कार्यकर्ता';
      acc.approvedAt = new Date().toLocaleDateString('mr-IN');
      acc.updatedAt = Date.now();

      if (mType === 'regular') {
        const creds = generateMembershipCredentials('regular', acc.mobile);
        acc.status = 'approved';
        acc.feeStatus = 'exempt';
        acc.membershipId = acc.membershipId || creds.membershipId;
        acc.password = normMobile10(acc.mobile) || creds.password;
        ensureApprovedMemberProfileSaved(acc);
        saveState();
        renderAll();
        openMemberWhatsAppMessage(acc.mobile, buildMemberApprovalWhatsAppMsg(acc));
        showToast(`✔ '${acc.name}' Regular Member म्हणून Approved! ID: ${acc.membershipId} • WhatsApp मेसेज उघडला आहे.`);
      } else {
        acc.status = 'payment_pending';
        acc.feeStatus = 'unpaid';
        saveState();
        renderAll();
        openMemberWhatsAppMessage(acc.mobile, buildNewMemberFeeRequestWhatsAppMsg(acc));
        showToast(`🆕 '${acc.name}' यांना New Member फी भरण्याची विनंती पाठवली आहे! (WhatsApp उघडले आहे)`);
      }
    }

    function generateNextRegFeeReceiptNo() {
      const prefix = 'REGFEE-';
      const existing = (state.memberAccounts || [])
        .map(m => String(m && m.feeReceiptNo || '').trim().toUpperCase())
        .filter(Boolean);
      const existingSet = new Set(existing);
      let maxNum = 0;
      const re = /^REGFEE-(\d+)$/;
      existing.forEach(no => {
        const match = no.match(re);
        if (match) {
          const n = parseInt(match[1], 10);
          if (!Number.isNaN(n) && n > maxNum) maxNum = n;
        }
      });
      let nextNum = maxNum + 1;
      let receiptNo = `${prefix}${String(nextNum).padStart(4, '0')}`;
      while (existingSet.has(receiptNo)) {
        nextNum += 1;
        receiptNo = `${prefix}${String(nextNum).padStart(4, '0')}`;
      }
      return receiptNo;
    }

    function ensureRegFeeReceiptNo(acc) {
      if (!acc) return '';
      if (!acc.feeReceiptNo) {
        acc.feeReceiptNo = generateNextRegFeeReceiptNo();
        acc.updatedAt = Date.now();
        saveState(false);
      }
      return acc.feeReceiptNo;
    }

    function confirmMemberFeePayment(accId) {
      if (!canVerifyMembers()) return;
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      if (!isFeeConfirmationForMe(acc)) {
        showToast('हे पेमेंट दुसऱ्या कार्यकर्त्याकडे (Receiver) Confirm साठी आहे.', true);
        return;
      }
      const creds = generateMembershipCredentials('new', acc.mobile);
      acc.status = 'approved';
      acc.feeStatus = 'confirmed';
      acc.membershipId = acc.membershipId || creds.membershipId;
      acc.feeReceiptNo = acc.feeReceiptNo || generateNextRegFeeReceiptNo();
      acc.password = normMobile10(acc.mobile) || creds.password;
      acc.feeConfirmedBy = userSession.name || userSession.role || 'कार्यकर्ता';
      acc.feeConfirmedAt = new Date().toLocaleDateString('mr-IN');
      acc.updatedAt = Date.now();
      ensureApprovedMemberProfileSaved(acc);
      saveState();
      renderAll();
      openMemberWhatsAppMessage(acc.mobile, buildMemberApprovalWhatsAppMsg(acc));
      showToast(`✔ Payment Received! '${acc.name}' Approved (ID: ${acc.membershipId} • पावती: ${acc.feeReceiptNo}). WhatsApp उघडले आहे.`);
    }

    function rejectMemberFeePayment(accId) {
      if (!canVerifyMembers()) return;
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      openConfirmModal(
        'फी पेमेंट नाकारायचे का?',
        `'${acc.name}' यांनी नोंदवलेले ₹${acc.feeAmount || 0} पेमेंट नाकारल्यास त्यांना पुन्हा पेमेंट तपशील भरावा लागेल.`,
        () => {
          acc.status = 'payment_pending';
          acc.feeStatus = 'unpaid';
          acc.feeRejectedBy = userSession.name || userSession.role || 'कार्यकर्ता';
          acc.feeRejectedAt = new Date().toLocaleDateString('mr-IN');
          acc.updatedAt = Date.now();
          saveState();
          renderAll();
          showToast('फी पेमेंट नाकारले गेले. सदस्य पुन्हा तपशील भरू शकतात.');
        }
      );
    }

    function getNewMemberFeeAmount() {
      const td = state.trustDetails || {};
      const fee = Number(td.newMemberFee);
      return Number.isFinite(fee) && fee > 0 ? fee : 1000;
    }

    function syncLiveFeeFormFromTrust() {
      const feeEl = document.getElementById('mem-fee-amount');
      if (feeEl) {
        feeEl.value = String(getNewMemberFeeAmount());
      }
    }

    function submitMemberFeePayment() {
      const myMob = normMobile10(userSession.mobile);
      const acc = (state.memberAccounts || []).find(m => normMobile10(m.mobile) === myMob);
      if (!acc) return;
      const amt = getNewMemberFeeAmount();
      const mode = (document.getElementById('mem-fee-mode')?.value || 'Cash').trim();
      const recRaw = (document.getElementById('mem-fee-receiver')?.value || '').trim();
      const ref = (document.getElementById('mem-fee-ref')?.value || '').trim();

      if (!amt || amt <= 0) {
        showToast('कृपया योग्य फी रक्कम (₹) टाका.', true);
        return;
      }
      if (!recRaw) {
        showToast('कृपया फी स्वीकारणाऱ्या कार्यकर्त्याचे नाव (Receiver) निवडा.', true);
        return;
      }
      const [recName, recMob] = recRaw.split('||');
      acc.feeAmount = amt;
      acc.feeMode = mode;
      acc.feeReceiverName = (recName || '').trim();
      acc.feeReceiverMobile = normMobile10(recMob || '');
      acc.feeRef = ref;
      acc.status = 'payment_submitted';
      acc.feeStatus = 'pending_confirmation';
      acc.feeSubmittedAt = new Date().toLocaleDateString('mr-IN');
      acc.updatedAt = Date.now();
      saveState();
      renderAll();
      showToast(`✔ ₹${amt} फी तपशील '${acc.feeReceiverName}' यांच्याकडे Approval साठी पाठवला गेला!`);
    }

    function resetMemberFeeSubmissionForEdit() {
      const myMob = normMobile10(userSession.mobile);
      const acc = (state.memberAccounts || []).find(m => normMobile10(m.mobile) === myMob);
      if (!acc) return;
      acc.status = 'payment_pending';
      acc.feeStatus = 'unpaid';
      acc.updatedAt = Date.now();
      saveState();
      renderAll();
    }

    function rejectOrDeleteMemberAccount(accId) {
      if (!canVerifyMembers()) {
        showToast('फक्त कार्यकर्ता / खजिनदार / अध्यक्ष सदस्य खाते काढू शकतात', true);
        return;
      }
      openConfirmModal(
        'सदस्य अर्ज / खाते काढायचे का?',
        'हा सदस्य अर्ज नाकारला जाईल किंवा खाते काढले जाईल आणि या व्यक्तीला Login करता येणार नाही.',
        () => {
          markDeleted(accId);
          const _delAcc1 = (state.memberAccounts || []).find(m => m.id === accId);
          if (_delAcc1) archiveAndRemoveMemberLinked(_delAcc1, 'Member record deleted');
          else state.memberAccounts = (state.memberAccounts || []).filter(m => m.id !== accId);
          saveState();
          renderAll();
          showToast('सदस्य अर्ज / खाते काढले गेले');
        }
      );
    }

    function rejectUnpaidNewMember(accId) {
      if (!canVerifyMembers()) {
        showToast('फक्त कार्यकर्ता / खजिनदार / अध्यक्ष सदस्य अर्ज Reject करू शकतात', true);
        return;
      }
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      openConfirmModal(
        'फी न भरल्याने नाव Reject करायचे का?',
        `'${acc.name || 'सदस्य'}' (${acc.mobile || '-'}) यांनी सदस्यत्व फी न भरल्यामुळे त्यांचा New Member अर्ज कायमचा Reject करून यादीतून काढायचा का?`,
        () => {
          const mob = acc.mobile;
          const nm = acc.name || 'सदस्य';
          markDeleted(accId);
          const _delAcc1 = (state.memberAccounts || []).find(m => m.id === accId);
          if (_delAcc1) archiveAndRemoveMemberLinked(_delAcc1, 'Member record deleted');
          else state.memberAccounts = (state.memberAccounts || []).filter(m => m.id !== accId);
          saveState();
          renderAll();
          const msg =
            `🙏 नमस्कार ${nm},
` +
            `*सिंधुदुर्ग मित्र मंडळ ट्रस्ट (अहमदाबाद)* मधील तुमचा *New Member* अर्ज सदस्यत्व शुल्क (Membership Fees) न भरल्यामुळे *Reject* करण्यात आला आहे.

` +
            `पुन्हा नोंदणी करण्यासाठी कृपया पोर्टलवर नवीन अर्ज भरा किंवा तुमच्या एरियातील कार्यकर्त्यांशी संपर्क साधा.`;
          openMemberWhatsAppMessage(mob, msg);
          showToast(`✕ '${nm}' यांचा अर्ज फी न भरल्यामुळे Reject केला गेला.`);
        }
      );
    }

    function renderMemberVerificationPanel() {
      if (!canVerifyMembers()) return '';
      const mList = Array.isArray(state.memberAccounts) ? state.memberAccounts : [];
      const pendingList = mList.filter(m => m && m.status === 'pending' && isMemberAccountInMyArea(m));
      const pendingFeeList = mList.filter(m => m && isFeeConfirmationForMe(m));
      const awaitingPaymentList = mList.filter(m => m && m.status === 'payment_pending' && isMemberAccountInMyArea(m));
      const approvedList = mList.filter(m => m && m.status === 'approved');
      const myRec = getCurrentKaryakartaRecord();
      const myAreaLabel = myRec && myRec.area ? ` • एरिया: ${esc(myRec.area)}` : '';

      const pendingHtml = pendingList.length === 0
        ? `<div class="p-2.5 rounded-lg bg-white border border-emerald-200 text-xs text-emerald-800">✔ सध्या ${myRec && myRec.area ? `'${esc(myRec.area)}' एरियामध्ये ` : ''}कोणताही प्रलंबित सदस्य नोंदणी अर्ज नाही.</div>`
        : `
          <div class="p-3 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
            <div class="text-xs font-bold text-amber-900">⏳ Approval साठी प्रलंबित सदस्य नोंदणी अर्ज (${pendingList.length})${myAreaLabel}</div>
            <div class="grid grid-cols-1 gap-2.5">
              ${pendingList.map(m => {
                const famCnt = (m.profileDraft && Array.isArray(m.profileDraft.familyMembers)) ? m.profileDraft.familyMembers.length : 0;
                const gavInfo = m.profileDraft && m.profileDraft.gav ? ` • 🏡 ${esc(m.profileDraft.gav)}` : '';
                return `
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-lg bg-white border border-amber-200 text-xs">
                  <div class="min-w-0">
                    <div class="font-bold text-navy text-sm truncate">${esc(m.name || 'सदस्य')}</div>
                    <div class="text-[11px] text-gray-600 mt-0.5">
                      📱 ${esc(m.mobile || '-')}
                      ${m.area ? ` • 📍 <strong class="text-navy">${esc(m.area)}</strong>` : ''}
                      ${gavInfo}
                      ${famCnt > 0 ? ` • 👨‍👩‍👧‍👦 +${famCnt} कुटुंब सदस्य` : ''}
                      ${m.createdAt ? ' • ' + new Date(m.createdAt).toLocaleDateString('mr-IN') : ''}
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button type="button" onclick="approveMemberAccount('${esc(m.id)}', 'regular')"
                      class="px-2.5 py-1.5 text-[11px] font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition">
                      1. ✔ Regular Member
                    </button>
                    <button type="button" onclick="approveMemberAccount('${esc(m.id)}', 'new')"
                      class="px-2.5 py-1.5 text-[11px] font-bold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition">
                      2. 🆕 New Member (फी)
                    </button>
                    <button type="button" onclick="rejectOrDeleteMemberAccount('${esc(m.id)}')"
                      class="px-2 py-1.5 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition">
                      ✕ Reject
                    </button>
                  </div>
                </div>`;
              }).join('')}
            </div>
          </div>
        `;

      const pendingFeeHtml = pendingFeeList.length === 0 ? '' : `
        <div class="p-3 rounded-lg bg-blue-50 border border-blue-300 space-y-2">
          <div class="text-xs font-bold text-blue-900">💰 नवीन सदस्य फी Payment Confirmation अर्ज (${pendingFeeList.length})</div>
          <div class="grid grid-cols-1 gap-2.5">
            ${pendingFeeList.map(m => `
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-lg bg-white border border-blue-200 text-xs">
                <div class="min-w-0">
                  <div class="font-bold text-navy text-sm">${esc(m.name || 'सदस्य')} — <span class="text-emerald-700">₹${Number(m.feeAmount || 0)}</span> (${esc(m.feeMode || 'Cash')})</div>
                  <div class="text-[11px] text-gray-600 mt-0.5">
                    📱 ${esc(m.mobile || '-')}
                    ${m.area ? ` • 📍 ${esc(m.area)}` : ''}
                    • Receiver: <strong>${esc(m.feeReceiverName || '-')}</strong>
                    ${m.feeRef ? ` • Ref: ${esc(m.feeRef)}` : ''}
                  </div>
                </div>
                <div class="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button type="button" onclick="confirmMemberFeePayment('${esc(m.id)}')"
                    class="px-2.5 py-1.5 text-[11px] font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition">
                    ✔ Payment Received
                  </button>
                  <button type="button" onclick="rejectMemberFeePayment('${esc(m.id)}')" title="पेमेंट चुकीचे असल्यास पुन्हा भरण्यासाठी परत पाठवा"
                    class="px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 transition">
                    ↩ पेमेंट नाकारा
                  </button>
                  <button type="button" onclick="rejectUnpaidNewMember('${esc(m.id)}')" title="फी न भरल्यास नाव कायमचे Reject करा"
                    class="px-2.5 py-1.5 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition">
                    ✕ नाव Reject
                  </button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;

      const awaitingPayHtml = awaitingPaymentList.length === 0 ? '' : `
        <div class="p-3 rounded-lg bg-stone-50 border border-stone-200 space-y-2">
          <div class="text-xs font-bold text-gray-800">💳 सदस्यत्व फी प्रलंबित असलेले New Members (${awaitingPaymentList.length})</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            ${awaitingPaymentList.map(m => `
              <div class="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-stone-200 text-xs">
                <div class="min-w-0">
                  <div class="font-bold text-navy truncate">${esc(m.name || 'सदस्य')}</div>
                  <div class="text-[11px] text-gray-500">📱 ${esc(m.mobile || '-')}${m.area ? ' • 📍 ' + esc(m.area) : ''}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" onclick="resendMemberCredentialsWhatsApp('${esc(m.id)}')"
                    class="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100">
                    💬 फी रिमाइंडर
                  </button>
                  <button type="button" onclick="rejectUnpaidNewMember('${esc(m.id)}')" title="फी न भरल्यास नाव Reject करा"
                    class="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100">
                    ✕ Reject
                  </button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;

      const expanded = !!(typeof regListExpanded !== 'undefined' && regListExpanded.memberAccounts);
      const rowsHtml = !expanded
        ? ''
        : (approvedList.length === 0
            ? `<p class="text-xs text-gray-500">अद्याप कोणतेही मंजूर सदस्य खाते नाही.</p>`
            : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                ${approvedList.map((m, idx) => {
                  const typeBadge = m.memberType === 'new'
                    ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">New • फी पूर्ण</span>'
                    : '<span class="text-[10px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-semibold">Regular</span>';
                  return `
                  <div class="flex items-center justify-between gap-2 p-2.5 rounded bg-white border border-gray-200 text-xs">
                    <div class="min-w-0">
                      <div class="font-bold text-navy truncate">${idx + 1}. ${esc(m.name || 'सदस्य')} ${typeBadge}</div>
                      <div class="text-[11px] text-gray-600 font-mono mt-0.5">
                        🆔 <strong>${esc(m.membershipId || '-')}</strong> • 🔑 <strong>${esc(m.password || '-')}</strong>
                      </div>
                      <div class="text-[11px] text-gray-500 truncate mt-0.5">
                        📱 ${esc(m.mobile || '-')}${m.area ? ' • 📍 ' + esc(m.area) : ''}${m.approvedBy ? ' • ✔ ' + esc(m.approvedBy) : ''}
                      </div>
                    </div>
                    <div class="flex flex-col gap-1 shrink-0">
                      <button type="button" onclick="resendMemberCredentialsWhatsApp('${esc(m.id)}')" title="WhatsApp वर ID व Password पाठवा"
                        class="px-2 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100">
                        💬 WA
                      </button>
                      <button type="button" onclick="rejectOrDeleteMemberAccount('${esc(m.id)}')" title="सदस्य खाते काढा (Remove)"
                        class="px-2 py-1 text-[11px] text-red-600 border border-red-200 rounded hover:bg-red-50">
                        🗑️
                      </button>
                    </div>
                  </div>`;
                }).join('')}
              </div>`);

      return `
        <section class="rounded-xl border border-navy/25 p-4 sm:p-5 bg-navy-subtle/40 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-navy">✅ सदस्य नोंदणी Approval व फी मंजुरी (Karyakarta Verification)</h3>
              <p class="text-[11px] text-gray-600">1. Regular Member केल्यास थेट Approved होऊन WhatsApp वर ID/Password जातो. 2. New Member केल्यास फी भरून Payment Received मंजूर केल्यावर ID/Password जातो.</p>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white border border-navy/20 text-navy">
              मंजूर: ${approvedList.length} • अर्ज: ${pendingList.length} • फी: ${pendingFeeList.length}
            </span>
          </div>
          ${pendingFeeHtml}
          ${pendingHtml}
          ${awaitingPayHtml}
          ${renderShowListButton('memberAccounts', approvedList.length, 'मंजूर सदस्य यादी पहा (Approved Members)')}
          ${renderApprovedMembersLinkedTable()}
          ${renderDeletedMembersArchivePanel()}
          ${rowsHtml}
        </section>
      `;
    }

    function refreshLoginKaryakartaSuggestions() {
      const sel = document.getElementById('login-karyakarta-select');
      if (sel) sel.remove();
    }

    let loginMemberRegState = {
      fullName: '',
      age: '',
      gender: '',
      maritalStatus: '',
      mobile: '',
      area: '',
      taluka: '',
      gav: '',
      address: '',
      education: '',
      occupation: ''
    };
    let loginMemberRegFamily = [];

    function resetLoginMemberRegForm() {
      loginMemberRegState = {
        fullName: '', age: '', gender: '', maritalStatus: '',
        mobile: '', area: '', taluka: '', gav: '', address: '',
        education: '', occupation: ''
      };
      loginMemberRegFamily = [];
    }

    function updateLoginMemberRegField(field, val) {
      loginMemberRegState[field] = val;
    }

    function addLoginMemberRegFamilyRow() {
      loginMemberRegFamily.push({ name: '', relation: '', age: '', gender: '', maritalStatus: '', mobile: '', education: '', occupation: '', sameAsMember: true });
      renderLoginMemberRegForm();
    }

    function removeLoginMemberRegFamilyRow(idx) {
      loginMemberRegFamily.splice(idx, 1);
      renderLoginMemberRegForm();
    }

    function updateLoginMemberRegFamilyField(idx, field, val) {
      if (loginMemberRegFamily[idx]) loginMemberRegFamily[idx][field] = val;
    }

    function renderLoginMemberRegForm() {
      const box = document.getElementById('login-member-reg-box');
      if (!box) return;
      const areas = typeof getAvailableSignupAreas === 'function' ? getAvailableSignupAreas() : [];
      const areaOptions = `<option value="">-- विभाग / एरिया निवडा * --</option>` +
        areas.map(a => `<option value="${esc(a)}" ${loginMemberRegState.area === a ? 'selected' : ''}>${esc(a)}</option>`).join('');
      const talukaOpts = typeof renderTalukaOptions === 'function' ? renderTalukaOptions(loginMemberRegState.taluka) : '<option value="">-- तालुका --</option>';

      const famHtml = loginMemberRegFamily.map((fm, idx) => `
        <div class="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold text-navy">👨‍👩‍👧‍👦 कुटुंब सदस्य #${idx + 1}</span>
            <button type="button" onclick="removeLoginMemberRegFamilyRow(${idx})"
              class="px-2 py-0.5 text-[11px] font-semibold text-red-600 bg-white border border-red-200 rounded hover:bg-red-50">
              🗑️ काढा
            </button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <input type="text" value="${esc(fm.name)}" placeholder="सदस्याचे पूर्ण नाव *"
              oninput="updateLoginMemberRegFamilyField(${idx}, 'name', this.value)"
              class="px-2.5 py-2 bg-white border border-stone-300 rounded-lg" />
            <select onchange="updateLoginMemberRegFamilyField(${idx}, 'relation', this.value)"
              class="px-2.5 py-2 bg-white border border-stone-300 rounded-lg">
              ${typeof renderRelationOptions === 'function' ? renderRelationOptions(fm.relation) : '<option value="">नाते</option>'}
            </select>
            <input type="number" min="0" max="120" value="${esc(fm.age)}" placeholder="वय (Age)"
              oninput="updateLoginMemberRegFamilyField(${idx}, 'age', this.value)"
              class="px-2.5 py-2 bg-white border border-stone-300 rounded-lg" />
            <input type="tel" value="${esc(fm.mobile)}" placeholder="मोबाईल नंबर (Optional)"
              oninput="updateLoginMemberRegFamilyField(${idx}, 'mobile', this.value)"
              class="px-2.5 py-2 bg-white border border-stone-300 rounded-lg" />
            <input type="text" value="${esc(fm.education)}" placeholder="शिक्षण (Education)"
              oninput="updateLoginMemberRegFamilyField(${idx}, 'education', this.value)"
              class="px-2.5 py-2 bg-white border border-stone-300 rounded-lg" />
            <input type="text" value="${esc(fm.occupation)}" placeholder="व्यवसाय / नोकरी"
              oninput="updateLoginMemberRegFamilyField(${idx}, 'occupation', this.value)"
              class="px-2.5 py-2 bg-white border border-stone-300 rounded-lg" />
          </div>
        </div>
      `).join('');

      box.innerHTML = `
        <div class="p-3.5 rounded-xl border border-stone-200 bg-stone-50/50 space-y-3 text-xs">
          <div class="font-bold text-navy text-sm border-b border-stone-200 pb-1.5">👤 सदस्य नोंदणी फॉर्म (Member Registration Form)</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div class="sm:col-span-2">
              <label class="block font-semibold text-gray-700 mb-1">पूर्ण नाव (Full Name) *</label>
              <input id="lmr-fullname" type="text" value="${esc(loginMemberRegState.fullName)}" placeholder="सदस्याचे पूर्ण नाव"
                oninput="updateLoginMemberRegField('fullName', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:border-navy" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">मोबाईल नंबर (WhatsApp) *</label>
              <input id="lmr-mobile" type="tel" value="${esc(loginMemberRegState.mobile)}" placeholder="१० अंकी मोबाईल नंबर"
                oninput="updateLoginMemberRegField('mobile', this.value); if (normMobile10(this.value).length === 10) checkAndRedirectIfAlreadyRegistered(this.value);"
                onchange="checkAndRedirectIfAlreadyRegistered(this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:border-navy" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">विभाग / एरिया (Area) *</label>
              <select id="lmr-area" onchange="updateLoginMemberRegField('area', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:border-navy">
                ${areaOptions}
              </select>
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">वय (Age) *</label>
              <input id="lmr-age" type="number" min="1" max="120" value="${esc(loginMemberRegState.age)}" placeholder="उदा. 40"
                oninput="updateLoginMemberRegField('age', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:outline-none focus:border-navy" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">लिंग (Gender)</label>
              <select onchange="updateLoginMemberRegField('gender', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                <option value="">-- निवडा --</option>
                <option value="Male" ${loginMemberRegState.gender === 'Male' ? 'selected' : ''}>पुरुष (Male)</option>
                <option value="Female" ${loginMemberRegState.gender === 'Female' ? 'selected' : ''}>महिला (Female)</option>
                <option value="Other" ${loginMemberRegState.gender === 'Other' ? 'selected' : ''}>इतर</option>
              </select>
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">तालुका (सिंधुदुर्ग)</label>
              <select onchange="updateLoginMemberRegField('taluka', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                ${talukaOpts}
              </select>
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">मूळ गाव (Gav)</label>
              <input type="text" value="${esc(loginMemberRegState.gav)}" placeholder="मूळ गावाचे नाव"
                oninput="updateLoginMemberRegField('gav', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div class="sm:col-span-2">
              <label class="block font-semibold text-gray-700 mb-1">निवासी पत्ता (Resident Address)</label>
              <input type="text" value="${esc(loginMemberRegState.address)}" placeholder="अहमदाबादमधील संपूर्ण पत्ता"
                oninput="updateLoginMemberRegField('address', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">शिक्षण (Education)</label>
              <input type="text" value="${esc(loginMemberRegState.education)}" placeholder="उदा. B.Com / B.E."
                oninput="updateLoginMemberRegField('education', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">व्यवसाय / नोकरी</label>
              <input type="text" value="${esc(loginMemberRegState.occupation)}" placeholder="व्यवसाय किंवा नोकरी"
                oninput="updateLoginMemberRegField('occupation', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
          </div>

          <div class="pt-2 border-t border-stone-200 space-y-2">
            <div class="flex items-center justify-between">
              <span class="font-bold text-navy">👨‍👩‍👧‍👦 कुटुंबातील सदस्य (${loginMemberRegFamily.length})</span>
              <button type="button" onclick="addLoginMemberRegFamilyRow()"
                class="px-2.5 py-1 text-[11px] font-semibold text-navy bg-navy-subtle border border-navy/25 rounded-lg hover:bg-navy hover:text-white transition">
                ➕ सदस्य जोडा
              </button>
            </div>
            ${famHtml}
          </div>

          <button type="button" onclick="submitFirstTimeMemberRegistration()"
            class="w-full py-3 px-4 text-sm font-bold text-white heritage-hero-bg rounded-lg shadow-md hover:opacity-95 transition">
            💾 नोंदणी सेव्ह करा व Approval साठी पाठवा →
          </button>
        </div>
      `;
    }

    function findRegisteredFamilyMember(mob10 = '', fullName = '', age = '') {
      const m10 = normMobile10(mob10);
      const normName = String(fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const normAge = String(age || '').trim();

      const matchFamilyRow = (f) => {
        if (!f) return false;
        const fMob = normMobile10(f.mobile || '');
        if (m10 && m10.length === 10 && fMob && fMob.length === 10 && fMob === m10) return true;
        if (normName && normAge) {
          const fName = String(f.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
          const fAge = String(f.age || '').trim();
          if (fName === normName && fAge && fAge === normAge) return true;
        }
        return false;
      };

      const lookupMembershipId = (primaryMob, fallbackId = '') => {
        if (fallbackId) return fallbackId;
        const pm10 = normMobile10(primaryMob || '');
        if (!pm10) return '';
        const a = (state.memberAccounts || []).find(x => normMobile10(x.mobile) === pm10 && x.membershipId);
        return a ? a.membershipId : '';
      };

      // 1. Check approved/saved Member Profiles (Directory)
      for (const p of (state.memberProfiles || [])) {
        if (!p || !Array.isArray(p.familyMembers)) continue;
        const found = p.familyMembers.find(matchFamilyRow);
        if (found) {
          return {
            familyMember: found,
            primaryName: p.fullName || p.name || '-',
            primaryMobile: normMobile10(p.mobile || ''),
            membershipId: lookupMembershipId(p.mobile, p.membershipId || ''),
            area: p.area || found.area || '-'
          };
        }
      }

      // 2. Check Member Accounts (approved / pending / fee pending drafts)
      for (const acc of (state.memberAccounts || [])) {
        const famList = acc && acc.profileDraft && Array.isArray(acc.profileDraft.familyMembers)
          ? acc.profileDraft.familyMembers
          : [];
        const found = famList.find(matchFamilyRow);
        if (found) {
          return {
            familyMember: found,
            primaryName: acc.name || (acc.profileDraft && acc.profileDraft.fullName) || '-',
            primaryMobile: normMobile10(acc.mobile || ''),
            membershipId: acc.membershipId || '',
            area: acc.area || found.area || '-'
          };
        }
      }

      return null;
    }

    async function submitFirstTimeMemberRegistration() {
      const errEl = document.getElementById('login-error-msg');
      const showRegErr = (msg) => {
        if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
      };
      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }

      const fullName = String(loginMemberRegState.fullName || '').trim();
      const mob10 = normMobile10(loginMemberRegState.mobile);
      const area = String(loginMemberRegState.area || '').trim();
      const age = String(loginMemberRegState.age || '').trim();

      if (!fullName) { showRegErr('कृपया तुमचे पूर्ण नाव टाका.'); document.getElementById('lmr-fullname')?.focus(); return; }
      if (!mob10 || mob10.length !== 10) { showRegErr('कृपया वैध १० अंकी मोबाईल नंबर (WhatsApp) टाका.'); document.getElementById('lmr-mobile')?.focus(); return; }
      if (!area) { showRegErr('कृपया तुमचा विभाग / एरिया निवडा.'); document.getElementById('lmr-area')?.focus(); return; }
      if (!age) { showRegErr('कृपया तुमचे वय (Age) टाका.'); document.getElementById('lmr-age')?.focus(); return; }

      await fetchLatestFromDriveBeforeCreate();
      if (!Array.isArray(state.memberAccounts)) state.memberAccounts = [];

      const exists = state.memberAccounts.find(m => normMobile10(m.mobile) === mob10);
        if (exists) {
          openAlreadyRegisteredCardDirect(exists, mob10);
          return;
        }

      const famExists = findRegisteredFamilyMember(mob10, fullName, age);
        if (famExists) {
          openAlreadyRegisteredCardDirect(famExists, mob10);
          return;
        }

      const cleanedFamily = loginMemberRegFamily
        .map(f => ({
          name: String(f.name || '').trim(),
          relation: String(f.relation || '').trim(),
          age: String(f.age || '').trim(),
          gender: String(f.gender || '').trim(),
          maritalStatus: String(f.maritalStatus || '').trim(),
          mobile: normMobile10(f.mobile || ''),
          education: String(f.education || '').trim(),
          occupation: String(f.occupation || '').trim(),
          sameAsMember: true,
          taluka: String(loginMemberRegState.taluka || '').trim(),
          gav: String(loginMemberRegState.gav || '').trim(),
          address: String(loginMemberRegState.address || '').trim(),
          area
        }))
        .filter(f => f.name !== '');

      for (const cf of cleanedFamily) {
        if (cf.mobile && cf.mobile.length === 10) {
          const dupPrimary = (state.memberAccounts || []).find(m => normMobile10(m.mobile) === cf.mobile);
          if (dupPrimary) {
            showRegErr(`You are already registered! कुटुंब सदस्य "${cf.name}" (${cf.mobile}) हे आधीच Membership ID ${dupPrimary.membershipId || '-'} अंतर्गत नोंदणीकृत आहेत.`);
            return;
          }
          const dupFam = findRegisteredFamilyMember(cf.mobile, cf.name, cf.age);
          if (dupFam) {
            showRegErr(`You are already registered! कुटुंब सदस्य "${cf.name}" (${cf.mobile}) हे आधीच ${dupFam.primaryName} (${dupFam.membershipId || 'Pending'}) यांच्या कुटुंबात नोंदणीकृत आहेत.`);
            return;
          }
        }
      }

      const nowTs = Date.now();
      const newAccObj = {
        id: uid('MACC'),
        name: fullName,
        mobile: mob10,
        area,
        membershipId: '',
        password: '',
        status: 'pending',
        memberType: '',
        feeStatus: '',
        feeAmount: 0,
        feeMode: '',
        feeReceiverName: '',
        feeReceiverMobile: '',
        feeRef: '',
        approvedBy: '',
        approvedAt: '',
        profileDraft: {
          fullName,
          age,
          gender: String(loginMemberRegState.gender || '').trim(),
          maritalStatus: String(loginMemberRegState.maritalStatus || '').trim(),
          mobile: mob10,
          taluka: String(loginMemberRegState.taluka || '').trim(),
          gav: String(loginMemberRegState.gav || '').trim(),
          address: String(loginMemberRegState.address || '').trim(),
          area,
          education: String(loginMemberRegState.education || '').trim(),
          occupation: String(loginMemberRegState.occupation || '').trim(),
          familyMembers: cleanedFamily
        },
        createdAt: nowTs,
        updatedAt: nowTs
      };
      state.memberAccounts.push(newAccObj);

      saveState();
      resetLoginMemberRegForm();
      renderLoginMemberRegForm();
      showMemberLoginStatusCard('pending', newAccObj, true);
      showToast(`✔ नोंदणी सेव्ह झाली! '${area}' कार्यकर्त्याकडे Approval साठी पाठवली आहे.`);
    }

    let loginDetectedMember = null;

    function showMemberLoginStatusCard(kind, acc, justSubmitted = false) {
      const cardEl = document.getElementById('login-member-status-card');
      if (!cardEl) return;
      if (kind === 'pending') {
        loginDetectedMember = null;
        setLoginAuthMode('pending_status');
        cardEl.innerHTML = `
          <div class="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 space-y-2.5 text-xs">
            <div class="text-sm font-bold text-amber-900">
              ${justSubmitted ? '✔ तुमचा नोंदणी फॉर्म सेव्ह झाला आहे!' : '⏳ तुमचा अर्ज Approval साठी प्रलंबित आहे'}
            </div>
            <p class="text-amber-900/90 leading-relaxed">
              तुमचा नोंदणी अर्ज संबंधित विभागाच्या कार्यकर्त्याकडे Approval साठी प्रलंबित आहे.
              सुरक्षेच्या कारणास्तव वैयक्तिक माहिती येथे दाखवली जात नाही. मंजुरीनंतर तुम्हाला WhatsApp वर पुढील माहिती व Membership ID मिळेल.
            </p>
            <div class="pt-1">
              <button type="button" onclick="resetMemberSmartLogin()"
                class="px-3.5 py-2 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-lg hover:bg-navy-subtle transition">
                ← दुसरा नंबर तपासा
              </button>
            </div>
          </div>
        `;
        cardEl.classList.remove('hidden');
      } else if (kind === 'approved') {
        loginDetectedMember = acc;
        setLoginAuthMode('login');
        cardEl.innerHTML = `
          <div class="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-3.5 space-y-2 text-xs">
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="text-sm font-bold text-emerald-900">✔ आधीच नोंदणीकृत (Already Registered)</div>
                <p class="text-emerald-900/90 mt-0.5 leading-relaxed">
                  सुरक्षेसाठी वैयक्तिक तपशील लपवले आहेत. लॉगिन करण्यासाठी तुमचा <strong>Membership ID</strong> आणि <strong>Password</strong> खाली टाका.
                </p>
              </div>
              <button type="button" onclick="resetMemberSmartLogin()"
                class="shrink-0 px-2.5 py-1 text-[11px] font-semibold text-navy bg-white border border-navy/25 rounded-lg hover:bg-navy-subtle">
                नंबर बदला
              </button>
            </div>
          </div>
        `;
        cardEl.classList.remove('hidden');
        const pInp = document.getElementById('login-pin-input');
        if (pInp) { pInp.value = ''; setTimeout(() => pInp.focus(), 40); }
      } else if (kind === 'family_registered') {
        loginDetectedMember = null;
        setLoginAuthMode('pending_status');
        cardEl.innerHTML = `
          <div class="rounded-xl border-2 border-red-300 bg-red-50 p-4 space-y-2.5 text-xs">
            <div class="text-sm font-bold text-red-900">
              ⚠️ You are already registered! (तुम्ही आधीच नोंदणीकृत आहात)
            </div>
            <p class="text-red-900/90 leading-relaxed">
              हा मोबाईल नंबर आधीच एका कुटुंब सदस्य यादीत नोंदणीकृत आहे. त्यामुळे तुम्ही पुन्हा नवीन सदस्य नोंदणी करू शकत नाही.
              सुरक्षेच्या कारणास्तव नोंदणी तपशील येथे दाखवले जात नाहीत.
            </p>
            <p class="text-[11px] text-red-800">
              पोर्टलमध्ये लॉगिन करण्यासाठी कृपया <strong>Already Registered</strong> मधून तुमचा <strong>Membership ID</strong> आणि <strong>Password</strong> वापरा.
            </p>
            <div class="pt-1">
              <button type="button" onclick="resetMemberSmartLogin()"
                class="px-3.5 py-2 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-lg hover:bg-navy-subtle transition">
                ← दुसरा नंबर / Membership ID टाका
              </button>
            </div>
          </div>
        `;
        cardEl.classList.remove('hidden');
      }
    }

    function resetMemberSmartLogin() {
      loginDetectedMember = null;
      const uInp = document.getElementById('login-karyakarta-name');
      const pInp = document.getElementById('login-pin-input');
      if (uInp) uInp.value = '';
      if (pInp) pInp.value = '';
      setLoginAuthMode('start');
      if (uInp) setTimeout(() => uInp.focus(), 30);
    }

    function setLoginAuthMode(mode) {
      loginAuthMode = mode;
      const errEl = document.getElementById('login-error-msg');
      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }

      const signupNameBox = document.getElementById('login-signup-name-box');
      const memberRegBox = document.getElementById('login-member-reg-box');
      const statusCard = document.getElementById('login-member-status-card');
      const memInfo = document.getElementById('login-member-info');
      const nameBox = document.getElementById('login-name-box');
      const pinBox = document.getElementById('login-pin-box');
      const userLabel = document.getElementById('login-user-label');
      const userInp = document.getElementById('login-karyakarta-name');
      const pinLabel = document.getElementById('login-pin-label');
      const pinInp = document.getElementById('login-pin-input');
      const forgotWrap = document.getElementById('login-forgot-wrap');
      const submitBtn = document.getElementById('login-submit-btn');

      const isMember = selectedLoginRole === 'member';
      const isMemStart = isMember && mode === 'start';
      const isMemSignup = isMember && mode === 'signup';
      const isMemPending = isMember && mode === 'pending_status';
      const isMemLogin = isMember && mode === 'login';

      if (signupNameBox) signupNameBox.classList.add('hidden');
      if (memInfo) {
        memInfo.classList.toggle('hidden', !(isMemStart || isMemLogin));
        if (isMemLogin) {
          memInfo.innerHTML = '<strong>Member प्रवेश:</strong> नवीन सदस्य नोंदणी फक्त आपल्या विभागातील <strong>कार्यकर्ता / खजानची / अध्यक्ष</strong> यांच्यामार्फत केली जाते. नोंदणी झाल्यावर WhatsApp वर मिळालेला तुमचा <strong>Membership ID (उदा. SMM-MEM-0001)</strong> आणि पासवर्ड म्हणून तुमचा <strong>नोंदणीकृत १० अंकी मोबाईल नंबर</strong> टाकून Login करा.';
        } else if (isMemStart) {
          memInfo.innerHTML = '<strong>Member प्रवेश:</strong> फक्त तुमचा <strong>१० अंकी मोबाईल नंबर</strong> टाकून <strong>पुढे जा</strong> दाबा — नवीन नोंदणी, फी भरणा किंवा लॉगिन आपोआप उघडेल.';
        }
      }
      if (statusCard && !isMemPending && !isMemLogin) {
        statusCard.classList.add('hidden');
        statusCard.innerHTML = '';
      }
      if (memberRegBox) {
        memberRegBox.classList.toggle('hidden', !isMemSignup);
        if (isMemSignup) renderLoginMemberRegForm();
      }
      if (nameBox) nameBox.classList.toggle('hidden', isMemSignup || isMemPending);
      if (pinBox) pinBox.classList.toggle('hidden', isMemSignup || isMemStart || isMemPending);
      if (submitBtn) submitBtn.classList.toggle('hidden', isMemSignup || isMemPending);
      if (forgotWrap) forgotWrap.classList.remove('hidden');
      const memResetBtn = document.getElementById('member-reset-pass-btn');
      if (memResetBtn) memResetBtn.classList.toggle('hidden', !isMember);

      if (isMember) {
        if (isMemStart) {
          if (userLabel) userLabel.textContent = 'तुमचा १० अंकी मोबाईल नंबर *';
          if (userInp) userInp.placeholder = '१० अंकी मोबाईल नंबर टाका';
          if (submitBtn) submitBtn.textContent = 'पुढे जा →';
        } else if (isMemLogin) {
          if (userLabel) userLabel.textContent = 'Membership ID (सदस्यत्व क्रमांक) *';
          if (userInp) userInp.placeholder = 'उदा. SMM-MEM-0001';
          if (pinLabel) pinLabel.textContent = 'Password (नोंदणीकृत १० अंकी मोबाईल नंबर) *';
          if (pinInp) pinInp.placeholder = 'नोंदणीकृत १० अंकी मोबाईल नंबर टाका';
          if (submitBtn) submitBtn.textContent = 'Member Login करा →';
        }
      } else if (selectedLoginRole === 'karyakarta') {
        if (userLabel) userLabel.textContent = 'कार्यकर्त्याचे नाव किंवा मोबाईल नंबर *';
        if (userInp) userInp.placeholder = 'तुमचे पूर्ण नाव किंवा १० अंकी मोबाईल नंबर टाका';
        if (pinLabel) pinLabel.textContent = 'PIN *';
        if (pinInp) pinInp.placeholder = 'कार्यकर्ता PIN टाका';
        if (submitBtn) submitBtn.textContent = 'Karyakarta Login करा →';
      } else if (selectedLoginRole === 'khajindar') {
        if (userLabel) userLabel.textContent = 'Khajanchi / Sah Khajanchi Mobile Number *';
        if (userInp) userInp.placeholder = 'संघटना वृक्षातील खजानची/सह खजानची मोबाईल नंबर';
        if (pinLabel) pinLabel.textContent = 'Password *';
        if (pinInp) pinInp.placeholder = 'Password टाका';
        if (submitBtn) submitBtn.textContent = 'Khajanchi Login करा →';
      } else if (selectedLoginRole === 'admin') {
        if (userLabel) userLabel.textContent = 'Adhyaksha / Upadhyaksha / Secretary / Sah Secretary Mobile *';
        if (userInp) userInp.placeholder = 'संघटना वृक्षातील पदाधिकाऱ्याचा मोबाईल नंबर';
        if (pinLabel) pinLabel.textContent = 'Password *';
        if (pinInp) pinInp.placeholder = 'Password टाका';
        if (submitBtn) submitBtn.textContent = 'Admin Login करा →';
      }
    }

    function backToRoleGrid() {
      memberTermsAccepted = false;
      const gridStep = document.getElementById('login-step-roles');
      const tncStep = document.getElementById('login-step-tnc');
      const formStep = document.getElementById('login-step-form');
      const errEl = document.getElementById('login-error-msg');
      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
      if (tncStep) tncStep.classList.add('hidden');
      if (formStep) formStep.classList.add('hidden');
      if (gridStep) gridStep.classList.remove('hidden');
    }

    
    let memberPortalChoice = 'new';

    function showAlreadyRegisteredPopup(detailText) {
      const modal = document.getElementById('already-registered-popup-modal');
      const msgEl = document.getElementById('already-registered-popup-msg');
      if (msgEl) {
        msgEl.textContent = detailText
          ? `You are already registered, please login by clicking Already Registered. (${detailText})`
          : 'You are already registered, please login by clicking Already Registered.';
      }
      if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('flex');
      }
    }

    function closeAlreadyRegisteredPopup() {
      const modal = document.getElementById('already-registered-popup-modal');
      if (!modal) return;
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function goToAlreadyRegisteredFromPopup() {
      closeAlreadyRegisteredPopup();
      selectMemberPortalChoice('existing');
    }

    function updateMemberPortalChoiceCards() {
      const wrap = document.getElementById('login-member-choice-cards');
      if (!wrap) return;
      const isMember = selectedLoginRole === 'member';
      wrap.classList.toggle('hidden', !isMember);
      wrap.classList.toggle('grid', isMember);

      const newCard = document.getElementById('member-choice-new-card');
      const exCard = document.getElementById('member-choice-existing-card');
      if (newCard) {
        newCard.className = memberPortalChoice === 'new'
          ? 'flex flex-col items-center justify-center text-center p-3.5 rounded-xl border-2 border-navy bg-navy-subtle/50 transition min-h-[104px]'
          : 'flex flex-col items-center justify-center text-center p-3.5 rounded-xl border-2 border-stone-200 hover:border-navy bg-white transition min-h-[104px]';
      }
      if (exCard) {
        exCard.className = memberPortalChoice === 'existing'
          ? 'flex flex-col items-center justify-center text-center p-3.5 rounded-xl border-2 border-navy bg-navy-subtle/50 transition min-h-[104px]'
          : 'flex flex-col items-center justify-center text-center p-3.5 rounded-xl border-2 border-stone-200 hover:border-navy bg-white transition min-h-[104px]';
      }
    }


    function openAlreadyRegisteredCardDirect(accOrFamily, rawMobileOrId) {
      const gridStep = document.getElementById('login-step-roles');
      const tncStep = document.getElementById('login-step-tnc');
      const formStep = document.getElementById('login-step-form');
      if (gridStep) gridStep.classList.add('hidden');
      if (tncStep) tncStep.classList.add('hidden');
      if (formStep) formStep.classList.remove('hidden');

      const memberId = (accOrFamily && (accOrFamily.membershipId || accOrFamily.primaryMembershipId)) || '';
      const mob10 = normMobile10((accOrFamily && accOrFamily.mobile) || rawMobileOrId || '');

      loginDetectedMember = (accOrFamily && accOrFamily.membershipId) ? accOrFamily : null;
      memberPortalChoice = 'existing';
      updateMemberPortalChoiceCards();
      setLoginAuthMode('login');

      const userInpEl = document.getElementById('login-karyakarta-name');
      const pinInpEl = document.getElementById('login-pin-input');
      if (userInpEl) {
        userInpEl.value = '';
      }
      if (pinInpEl) {
        pinInpEl.value = '';
      }

      if (accOrFamily && accOrFamily.status && accOrFamily.status !== 'approved') {
        showMemberLoginStatusCard(accOrFamily.status, accOrFamily, false);
      } else {
        showMemberLoginStatusCard('already_registered', { status: 'approved' }, false);
      }

      const errEl = document.getElementById('login-error-msg');
      if (errEl) {
        errEl.textContent = 'हा नंबर आधीच नोंदणीकृत आहे. कृपया तुमचा Membership ID आणि Password स्वतः टाकून Login करा.';
        errEl.classList.remove('hidden');
      }

      showToast('⚠️ Already Registered! थेट Already Registered कार्ड उघडले आहे.', true);
      setTimeout(() => document.getElementById('login-karyakarta-name')?.focus(), 40);
    }

    function checkAndRedirectIfAlreadyRegistered(rawVal) {
      if (selectedLoginRole !== 'member') return false;
      const trimmed = String(rawVal || '').trim();
      if (!trimmed) return false;
      const mob10 = normMobile10(trimmed);
      const upper = trimmed.toUpperCase();
      const list = Array.isArray(state.memberAccounts) ? state.memberAccounts : [];
      const acc = list.find(m =>
        (m.membershipId && String(m.membershipId).trim().toUpperCase() === upper) ||
        (mob10 && mob10.length === 10 && normMobile10(m.mobile) === mob10)
      );
      if (acc) {
        openAlreadyRegisteredCardDirect(acc, trimmed);
        return true;
      }
      if (mob10 && mob10.length === 10) {
        const famMatch = findRegisteredFamilyMember(mob10);
        if (famMatch) {
          openAlreadyRegisteredCardDirect(famMatch, mob10);
          return true;
        }
      }
      return false;
    }

    function selectMemberPortalChoice(choice) {
      memberPortalChoice = choice === 'existing' ? 'existing' : 'new';
      updateMemberPortalChoiceCards();
      if (memberPortalChoice === 'new') {
        const tncStep = document.getElementById('login-step-tnc');
        const formStep = document.getElementById('login-step-form');
        if (tncStep) tncStep.classList.add('hidden');
        if (formStep) formStep.classList.remove('hidden');
        loginAuthMode = 'start';
        setLoginAuthMode('start');
      } else {
        loginAuthMode = 'login';
        setLoginAuthMode('login');
      }
    }

    let memberTermsAccepted = false;
    let memberPostLoginTncAccepted = false;

    function getNewMemberFeeDisplay() {
      try {
        const fee = (typeof state !== 'undefined' && state && state.trustProfile && Number(state.trustProfile.newMemberFee) > 0)
          ? Number(state.trustProfile.newMemberFee)
          : 1000;
        return '₹' + fee.toLocaleString('en-IN');
      } catch (e) {
        return '₹1,000';
      }
    }

    function showMemberTermsPage() {
      memberTermsAccepted = false;
      const feeStr = getNewMemberFeeDisplay();
      const badgeEl = document.getElementById('tnc-new-member-fee-badge');
      const textEl = document.getElementById('tnc-new-member-fee-text');
      if (badgeEl) badgeEl.textContent = 'Fee: ' + feeStr;
      if (textEl) textEl.textContent = feeStr;
      const gridStep = document.getElementById('login-step-roles');
      const tncStep = document.getElementById('login-step-tnc');
      const formStep = document.getElementById('login-step-form');
      const chk = document.getElementById('member-tnc-accept-chk');
      const err = document.getElementById('member-tnc-error-msg');
      if (chk) chk.checked = false;
      if (err) err.classList.add('hidden');
      if (gridStep) gridStep.classList.add('hidden');
      if (formStep) formStep.classList.add('hidden');
      if (tncStep) tncStep.classList.remove('hidden');
    }

    function backToMemberChoiceFromTnc() {
      const tncStep = document.getElementById('login-step-tnc');
      const formStep = document.getElementById('login-step-form');
      if (tncStep) tncStep.classList.add('hidden');
      if (formStep) formStep.classList.remove('hidden');
      memberPortalChoice = 'new';
      updateMemberPortalChoiceCards();
      loginAuthMode = 'start';
      setLoginAuthMode('start');
    }

    function acceptMemberTermsAndOpenForm() {
      const chk = document.getElementById('member-tnc-accept-chk');
      const err = document.getElementById('member-tnc-error-msg');
      if (!chk || !chk.checked) {
        if (err) err.classList.remove('hidden');
        return;
      }
      if (err) err.classList.add('hidden');
      memberTermsAccepted = true;
      const tncStep = document.getElementById('login-step-tnc');
      const formStep = document.getElementById('login-step-form');
      if (tncStep) tncStep.classList.add('hidden');
      if (formStep) formStep.classList.remove('hidden');
    }

    function openMemberRegisteredTncModal() {
      const existing = document.getElementById('registered-member-tnc-modal');
      if (existing) existing.remove();
      const modal = document.createElement('div');
      modal.id = 'registered-member-tnc-modal';
      modal.className = 'no-print fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4';
      modal.innerHTML = `
        <div class="bg-white border border-stone-200 rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
          <div class="border-b border-stone-200 pb-3">
            <h3 class="text-base sm:text-lg font-bold text-navy">📜 Terms &amp; Conditions (नोंदणीकृत सदस्य नियम व अटी)</h3>
            <p class="text-xs text-gray-500 mt-0.5">पोर्टल वापरण्यापूर्वी सर्व सदस्य नियम व अटी स्वीकारणे आवश्यक आहे.</p>
          </div>
          <div class="overflow-y-auto space-y-2.5 text-xs text-gray-800 leading-relaxed bg-[#FFFBF5] border border-stone-200 rounded-xl p-4 flex-1">
            <ol class="list-decimal pl-5 space-y-2">
              <li>दिलेली सर्व सदस्य व कुटुंब माहिती खरी, अचूक व अद्ययावत ठेवणे बंधनकारक राहील.</li>
              <li>मंडळाचे संविधान, वार्षिक संमेलन नियम, वर्गणी/फी धोरण व ट्रस्टच्या सर्व निर्णयांचे पालन करणे आवश्यक आहे.</li>
              <li>Membership ID, Password/PIN व लॉगिन तपशील गोपनीय ठेवण्याची जबाबदारी संबंधित सदस्याची राहील.</li>
              <li>डिजिटल पावत्या, हळदीकुंकू QR पास व प्रवेश नियम मंडळाच्या पडताळणी व ऑडिटच्या अधीन राहतील.</li>
              <li>पोर्टलचा गैरवापर, खोटी माहिती किंवा अनधिकृत कृती आढळल्यास सदस्यत्व/प्रवेश मर्यादित करण्याचा अधिकार ट्रस्टकडे राहील.</li>
              <li>भविष्यातील संमेलन, कार्यक्रम व धोरणात्मक बदलांचे सर्व नियम नोंदणीकृत सदस्यांना लागू राहतील.</li>
            </ol>
          </div>
          <label class="flex items-start gap-2.5 p-3 rounded-xl border border-stone-200 bg-stone-50 cursor-pointer text-xs text-gray-800">
            <input id="reg-member-tnc-chk" type="checkbox" class="mt-0.5 rounded border-gray-300 text-navy" />
            <span>मी सर्व <strong>Member Terms &amp; Conditions</strong> वाचले असून मला ते मान्य आहेत (I Accept).</span>
          </label>
          <p id="reg-member-tnc-err" class="text-xs text-red-600 font-semibold hidden">
            कृपया वरील सर्व नियम व अटी स्वीकारून (Accept) बॉक्स टिक करा.
          </p>
          <div class="flex justify-end gap-2 pt-2 border-t border-stone-200">
            <button type="button" onclick="declineRegisteredMemberTnc()"
              class="px-3.5 py-2 text-xs font-semibold text-gray-700 bg-stone-100 hover:bg-stone-200 rounded-lg">
              लॉगआउट (Logout)
            </button>
            <button type="button" onclick="acceptRegisteredMemberTnc()"
              class="px-4 py-2 text-xs font-bold text-white bg-navy hover:bg-navy-light rounded-lg">
              Accept &amp; Continue →
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }

    function acceptRegisteredMemberTnc() {
      const chk = document.getElementById('reg-member-tnc-chk');
      const err = document.getElementById('reg-member-tnc-err');
      if (!chk || !chk.checked) {
        if (err) err.classList.remove('hidden');
        return;
      }
      memberPostLoginTncAccepted = true;
      const modal = document.getElementById('registered-member-tnc-modal');
      if (modal) modal.remove();
    }

    function declineRegisteredMemberTnc() {
      const modal = document.getElementById('registered-member-tnc-modal');
      if (modal) modal.remove();
      logoutToLoginScreen();
    }

    function openRoleLoginForm(role) {
      selectLoginRole(role);
      if (role === 'member') {
        memberPortalChoice = 'new';
        updateMemberPortalChoiceCards();
        loginAuthMode = 'start';
        setLoginAuthMode('start');
      } else {
        memberPortalChoice = 'new';
        updateMemberPortalChoiceCards();
      }
      const gridStep = document.getElementById('login-step-roles');
      const tncStep = document.getElementById('login-step-tnc');
      const formStep = document.getElementById('login-step-form');
      if (gridStep) gridStep.classList.add('hidden');
      if (tncStep) tncStep.classList.add('hidden');
      if (formStep) formStep.classList.remove('hidden');
    }


    function openMemberPasswordResetModal() {
      const modal = document.getElementById('member-password-reset-modal');
      if (!modal) return;
      const curId = (document.getElementById('login-karyakarta-name')?.value || '').trim();
      const idInp = document.getElementById('mpr-member-id');
      const mobInp = document.getElementById('mpr-mobile');
      const p1 = document.getElementById('mpr-new-pass');
      const p2 = document.getElementById('mpr-confirm-pass');
      const err = document.getElementById('mpr-error-msg');
      if (idInp) idInp.value = /^SMM-/i.test(curId) ? curId.toUpperCase() : '';
      if (mobInp) mobInp.value = normMobile10(curId);
      if (p1) p1.value = '';
      if (p2) p2.value = '';
      if (err) { err.textContent = ''; err.classList.add('hidden'); }
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      setTimeout(() => (idInp && !idInp.value ? idInp : mobInp)?.focus(), 40);
    }

    function closeMemberPasswordResetModal() {
      const modal = document.getElementById('member-password-reset-modal');
      if (!modal) return;
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    async function submitMemberPasswordReset() {
      const errEl = document.getElementById('mpr-error-msg');
      const showErr = (m) => { if (errEl) { errEl.textContent = m; errEl.classList.remove('hidden'); } };
      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }

      const rawId = (document.getElementById('mpr-member-id')?.value || '').trim().toUpperCase();
      const mob10 = normMobile10(document.getElementById('mpr-mobile')?.value || '');
      const newPass = (document.getElementById('mpr-new-pass')?.value || '').trim();
      const confirmPass = (document.getElementById('mpr-confirm-pass')?.value || '').trim();

      if (!rawId && mob10.length !== 10) {
        showErr('कृपया Membership ID किंवा नोंदणीकृत १० अंकी मोबाईल नंबर टाका.');
        return;
      }
      if (newPass.length < 4) {
        showErr('नवीन Password किमान ४ अक्षरे/अंकांचा असावा.');
        return;
      }
      if (newPass !== confirmPass) {
        showErr('नवीन Password व Confirm Password जुळत नाहीत.');
        return;
      }

      if (typeof fetchLatestFromDriveBeforeCreate === 'function') {
        try { await fetchLatestFromDriveBeforeCreate(); } catch (e) {}
      }
      if (!Array.isArray(state.memberAccounts)) state.memberAccounts = [];

      const acc = state.memberAccounts.find(m =>
        (rawId && String(m.membershipId || '').trim().toUpperCase() === rawId) ||
        (mob10.length === 10 && normMobile10(m.mobile) === mob10)
      );
      if (!acc) {
        showErr('हा Registered Member सापडला नाही. कृपया योग्य Membership ID व मोबाईल नंबर तपासा.');
        return;
      }
      if (rawId && acc.membershipId && String(acc.membershipId).trim().toUpperCase() !== rawId) {
        showErr('Membership ID व मोबाईल नंबर जुळत नाहीत.');
        return;
      }
      if (mob10.length === 10 && acc.mobile && normMobile10(acc.mobile) !== mob10) {
        showErr('नोंदणीकृत मोबाईल नंबर जुळत नाही.');
        return;
      }

      acc.password = newPass;
      acc.customPassword = newPass;
      acc.passwordResetAt = new Date().toISOString();
      acc.updatedAt = Date.now();

      saveState();
      if (typeof syncToGoogleDrive === 'function') {
        try { await syncToGoogleDrive(true); } catch (e) {}
      }

      closeMemberPasswordResetModal();
      memberPortalChoice = 'existing';
      updateMemberPortalChoiceCards();
      setLoginAuthMode('login');
      const userInp = document.getElementById('login-karyakarta-name');
      const pinInp = document.getElementById('login-pin-input');
      if (userInp) userInp.value = acc.membershipId || rawId || mob10;
      if (pinInp) pinInp.value = newPass;
      showToast('✅ Member Password Reset झाला आहे! आता Login करा.');
    }

    function openForgotPasswordModal() {
      openPinManagerModal(selectedLoginRole === 'member' ? 'karyakarta' : selectedLoginRole);
      switchPinManagerMode('forgot');
    }

    function selectLoginRole(role) {
      selectedLoginRole = role;
      loginAuthMode = role === 'member' ? 'signup' : 'login';
      const roleTitles = {
        member: '👥 Member Portal (नोंदणी / फी / Login)',
        karyakarta: '🤝 Karyakarta Portal (कार्यकर्ता प्रवेश)',
        khajindar: '💰 Khajanchi Login (खजानची व सह खजानची)',
        admin: '👑 Admin Login (अध्यक्ष / उपाध्यक्ष / सेक्रेटरी / सह सेक्रेटरी)'
      };
      const titleEl = document.getElementById('login-selected-role-title');
      if (titleEl) titleEl.textContent = roleTitles[role] || 'Login';

      const authTabs = document.getElementById('login-auth-mode-tabs');
      const memInfo = document.getElementById('login-member-info');
      const nameBox = document.getElementById('login-name-box');
      const fullNameInp = document.getElementById('login-signup-fullname');
      const userInp = document.getElementById('login-karyakarta-name');
      const userHint = document.getElementById('login-user-hint');
      const pinBox = document.getElementById('login-pin-box');
      const pinInp = document.getElementById('login-pin-input');
      const errEl = document.getElementById('login-error-msg');

      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
      if (fullNameInp) fullNameInp.value = '';
      if (pinInp) pinInp.value = '';
      if (userInp) userInp.value = '';

      loginDetectedMember = null;
      if (authTabs) { authTabs.classList.add('hidden'); authTabs.classList.remove('grid'); }
      if (memInfo) memInfo.classList.toggle('hidden', role !== 'member');
      if (nameBox) nameBox.classList.remove('hidden');
      if (pinBox) pinBox.classList.remove('hidden');

      if (userHint) {
        if (role === 'karyakarta') {
          userHint.textContent = 'फक्त तुमचे नाव किंवा मोबाईल नंबर आणि PIN टाकून थेट Login करा.';
          userHint.classList.remove('hidden');
        } else if (role === 'khajindar') {
          userHint.textContent = 'फक्त संघटना वृक्षातील खजानची व सह खजानची यांचा नोंदणीकृत मोबाईल नंबर व पासवर्ड ग्राह्य धरला जातो.';
          userHint.classList.remove('hidden');
        } else if (role === 'admin') {
          userHint.textContent = 'फक्त संघटना वृक्षातील अध्यक्ष, उपाध्यक्ष, सेक्रेटरी व सह सेक्रेटरी यांचा मोबाईल नंबर व पासवर्ड ग्राह्य धरला जातो.';
          userHint.classList.remove('hidden');
        } else {
          userHint.classList.add('hidden');
        }
      }

      setLoginAuthMode(role === 'member' ? 'start' : 'login');
      if (userInp) {
        setTimeout(() => userInp.focus(), 30);
      }
    }

    async function handleLoginSubmit() {
      if (selectedLoginRole === 'member' && memberPortalChoice === 'new') {
        const preVal = (document.getElementById('lmr-mobile')?.value || document.getElementById('login-karyakarta-name')?.value || '').trim();
        if (checkAndRedirectIfAlreadyRegistered(preVal)) {
          return;
        }
        if (!memberTermsAccepted) {
          showMemberTermsPage();
          const err = document.getElementById('member-tnc-error-msg');
          if (err) err.classList.remove('hidden');
          return;
        }
      }
      const errEl = document.getElementById('login-error-msg');
      if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }

      const showLoginErr = (msg) => {
        if (errEl) {
          errEl.textContent = msg;
          errEl.classList.remove('hidden');
        }
      };

      const rawMobile = (document.getElementById('login-karyakarta-name')?.value || '').trim();
      const mob10 = normMobile10(rawMobile);
      const pwd = (document.getElementById('login-pin-input')?.value || '').trim();

      if (selectedLoginRole === 'member') {
        if (loginAuthMode === 'signup') {
          await submitFirstTimeMemberRegistration();
          return;
        }

        await fetchLatestFromDriveBeforeCreate();
        if (!Array.isArray(state.memberAccounts)) state.memberAccounts = [];

        if (loginAuthMode === 'start') {
          if (!rawMobile) {
            showLoginErr('कृपया तुमचा १० अंकी मोबाईल नंबर टाका.');
            return;
          }
          const rawUpper = rawMobile.toUpperCase();
          const acc = state.memberAccounts.find(m =>
            (m.membershipId && String(m.membershipId).trim().toUpperCase() === rawUpper) ||
            (mob10 && mob10.length === 10 && normMobile10(m.mobile) === mob10)
          );
          if (!acc) {
            if (!mob10 || mob10.length !== 10) {
              showLoginErr('हा Membership ID सापडला नाही. नवीन नोंदणीसाठी कृपया तुमचा १० अंकी मोबाईल नंबर टाका.');
              return;
            }
            // Check if this mobile is already registered as a Family Member under an existing Membership ID
            const famMatch = findRegisteredFamilyMember(mob10);
            if (famMatch) {
              openAlreadyRegisteredCardDirect(famMatch, mob10);
              return;
            }
            // Case 1: First-time member -> open Registration Form directly with mobile pre-filled
            resetLoginMemberRegForm();
            loginMemberRegState.mobile = mob10;
            setLoginAuthMode('signup');
            setTimeout(() => document.getElementById('lmr-fullname')?.focus(), 40);
            showToast('📝 नवीन सदस्य नोंदणी फॉर्म उघडला आहे. कृपया तुमची माहिती भरा.');
            return;
          }
          if (acc.status === 'pending') {
            // Case 2: Approval pending -> show clean Status Card
            showMemberLoginStatusCard('pending', acc, false);
            return;
          }
          if (acc.status === 'payment_pending' || acc.status === 'payment_submitted') {
            // Case 3: New Member fee pending / submitted -> open Fee Payment Form / Fee Status directly
            memberModeTab = ''; newMemberFormOpen = false; regMemberEditMode = false;
            userSession = { loggedIn: true, role: 'member', name: acc.name || 'सदस्य', mobile: normMobile10(acc.mobile) };
          } else if (acc.status === 'approved') {
            // Case 4: Approved -> Redirect directly to Already Registered login card with Membership ID pre-filled (no T&C)
            openAlreadyRegisteredCardDirect(acc, rawMobile);
            return;
          } else {
            showMemberLoginStatusCard('pending', acc, false);
            return;
          }
        } else {
          // Password step for detected Approved Member OR direct Already Registered (Membership ID + Password) login
          let acc = loginDetectedMember
            ? (state.memberAccounts.find(m => m.id === loginDetectedMember.id || normMobile10(m.mobile) === normMobile10(loginDetectedMember.mobile)) || loginDetectedMember)
            : null;
          if (!acc && rawMobile) {
            const rawUpper = rawMobile.toUpperCase();
            acc = state.memberAccounts.find(m =>
              (m.membershipId && String(m.membershipId).trim().toUpperCase() === rawUpper) ||
              (mob10 && mob10.length === 10 && normMobile10(m.mobile) === mob10)
            ) || null;
          }
          if (!acc) {
            showLoginErr('हा Membership ID किंवा मोबाईल नंबर सापडला नाही. कृपया योग्य Membership ID (उदा. SMM-MEM-0001) किंवा नोंदणीकृत १० अंकी मोबाईल नंबर टाका.');
            return;
          }
          if (acc.status === 'pending') {
            showMemberLoginStatusCard('pending', acc, false);
            return;
          }
          const pwdMob10 = normMobile10(pwd);
          if (!pwd || pwd.length < 4) {
            showLoginErr('कृपया WhatsApp वर मिळालेला Password (नोंदणीकृत १० अंकी मोबाईल नंबर) टाका.');
            return;
          }
          const accMob = normMobile10(acc.mobile);
          const isPwdOk = (accMob && accMob.length === 10 && pwdMob10 === accMob) || (String(acc.password || '').trim() === pwd);
          if (!isPwdOk) {
            showLoginErr('चुकीचा Password! कृपया WhatsApp वर मिळालेला Password (तुमचा १० अंकी मोबाईल नंबर) टाका.');
            return;
          }
          ensureApprovedMemberProfileSaved(acc);
          memberModeTab = ''; newMemberFormOpen = false; regMemberEditMode = false;
          userSession = { loggedIn: true, role: 'member', name: acc.name || 'सदस्य', mobile: accMob, membershipId: acc.membershipId || '' };
        }
      } else if (selectedLoginRole === 'karyakarta') {
        if (!rawMobile) {
          showLoginErr('कृपया कार्यकर्त्याचे नाव किंवा मोबाईल नंबर टाका.');
          return;
        }
        if (!pwd) {
          showLoginErr('कृपया कार्यकर्ता PIN टाका.');
          return;
        }
        if (pwd !== getKaryakartaPin() && pwd !== getAdminPin()) {
          await fetchLatestFromDriveBeforeCreate();
        }
        if (pwd !== getKaryakartaPin() && pwd !== getAdminPin()) {
          showLoginErr('चुकीचा PIN! कृपया योग्य कार्यकर्ता PIN टाका.');
          return;
        }
        const matched = (state.karyakartas || []).find(k => {
          const kName = String(k.name || '').trim().toLowerCase();
          const kMob = normMobile10(k.mobile);
          return (kName && kName === rawMobile.toLowerCase()) || (mob10 && kMob && kMob === mob10);
        });
        const displayName = matched ? matched.name : rawMobile;
        const resolvedMob = mob10 || (matched ? normMobile10(matched.mobile) : '');
        userSession = { loggedIn: true, role: 'karyakarta', name: displayName, mobile: resolvedMob };
      } else if (selectedLoginRole === 'khajindar') {
        if (!mob10 || mob10.length !== 10) {
          showLoginErr('कृपया १० अंकी मोबाईल नंबर टाका.');
          return;
        }
        if (!pwd) {
          showLoginErr('कृपया Password टाका.');
          return;
        }
        await fetchLatestFromDriveBeforeCreate();
        const leader = findMatchingTreeLeader(mob10, 'khajindar');
        if (!leader) {
          showLoginErr('प्रवेश नाकारला! हा मोबाईल नंबर संघटना वृक्षातील खजानची किंवा सह खजानची यांच्या नावावर नोंदणीकृत नाही.');
          return;
        }
        if (pwd !== getKhajindarPin() && pwd !== getAdminPin()) {
          showLoginErr('चुकीचा Password!');
          return;
        }
        userSession = { loggedIn: true, role: 'khajindar', name: leader.name || 'खजानची', mobile: mob10 };
        state.currentPage = 4;
        state.regSubTab = 'vargani';
        karyakartaSummaryExpanded = true;
      } else if (selectedLoginRole === 'admin') {
        if (!mob10 || mob10.length !== 10) {
          showLoginErr('कृपया १० अंकी मोबाईल नंबर टाका.');
          return;
        }
        if (!pwd) {
          showLoginErr('कृपया Password टाका.');
          return;
        }
        await fetchLatestFromDriveBeforeCreate();
        const leader = findMatchingTreeLeader(mob10, 'admin');
        if (!leader) {
          showLoginErr('प्रवेश नाकारला! हा मोबाईल नंबर संघटना वृक्षातील अध्यक्ष, उपाध्यक्ष, सेक्रेटरी किंवा सह सेक्रेटरी यांच्या नावावर नाही.');
          return;
        }
        if (pwd !== getAdminPin()) {
          showLoginErr('चुकीचा Admin Password!');
          return;
        }
        userSession = { loggedIn: true, role: 'admin', name: leader.name || 'अध्यक्ष', mobile: mob10 };
      }

      try {
        const rawSaved = localStorage.getItem(STORAGE_KEY);
        if (rawSaved) {
          const parsedSaved = JSON.parse(rawSaved);
          const locV = (state.registrations && state.registrations.vargani) || [];
          const savV = (parsedSaved.registrations && parsedSaved.registrations.vargani) || [];
          const locD = (state.registrations && state.registrations.donations) || [];
          const savD = (parsedSaved.registrations && parsedSaved.registrations.donations) || [];
          if (savV.length > locV.length || savD.length > locD.length) {
            state = loadState();
          }
        }
      } catch (e) {}
      saveState(false);
      saveUserSession();
      applyLoginVisibility();
      renderAll();
      setTimeout(() => syncWithGoogleDrive(true), 400);

    }

    function logoutToLoginScreen() {
      stopLaniCamera();
      try { if (typeof state !== 'undefined' && state) localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
      userSession = { loggedIn: false, role: 'member', name: '' };
      saveUserSession();
      applyLoginVisibility();
      backToRoleGrid();
    }

    function applyLoginVisibility() {
      const loginEl = document.getElementById('login-screen');
      const appEl = document.getElementById('app-shell');
      if (!loginEl || !appEl) return;
      if (userSession.loggedIn) {
        loginEl.classList.add('hidden');
        appEl.classList.remove('hidden');
        appEl.classList.add('flex');
      } else {
        loginEl.classList.remove('hidden');
        appEl.classList.add('hidden');
        appEl.classList.remove('flex');
      }
    }

    function matchesCurrentKaryakarta(receiverName) {
      if (!isKaryakartaRole()) return true;
      const myName = (userSession.name || '').trim().toLowerCase();
      if (!myName) return false;
      return String(receiverName || '').trim().toLowerCase() === myName;
    }

    function getVisibleVargani() {
      const all = state.registrations.vargani || [];
      if (isKhajindarOrAdmin()) return all;
      if (isKaryakartaRole()) return all.filter(v => matchesCurrentKaryakarta(v.receiverName));
      return [];
    }

    function getVisibleDonations() {
      const all = state.registrations.donations || [];
      if (isKhajindarOrAdmin()) return all;
      if (isKaryakartaRole()) return all.filter(d => matchesCurrentKaryakarta(d.receiverName));
      return [];
    }

    function updateRoleHeaderUI() {
      const badge = document.getElementById('role-badge-btn');
      const impBtn = document.getElementById('header-import-btn');
      const rstBtn = document.getElementById('header-reset-btn');
      const expBtn = document.querySelector('button[onclick="exportBackup()"]');
      const prtBtn = document.querySelector('button[onclick="printFullReport()"]');

      if (badge) {
        if (userSession.role === 'admin') {
          badge.textContent = 'अध्यक्ष / Admin (बदला)';
          badge.className = 'px-2.5 py-1.5 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light transition';
        } else if (userSession.role === 'khajindar') {
          badge.textContent = 'खजिनदार टीम (बदला)';
          badge.className = 'px-2.5 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-100 border border-emerald-300 rounded hover:bg-emerald-200 transition';
        } else if (userSession.role === 'karyakarta') {
          const nm = userSession.name ? `कार्यकर्ता: ${userSession.name}` : 'कार्यकर्ता';
          badge.textContent = `${nm} (बदला)`;
          badge.className = 'px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 transition';
        } else {
          badge.textContent = 'सदस्य / Member (बदला)';
          badge.className = 'px-2.5 py-1.5 text-xs font-semibold text-navy bg-navy-subtle border border-navy/30 rounded hover:bg-navy hover:text-white transition';
        }
      }
      const pinBtn = document.getElementById('header-pin-btn');
      if (pinBtn) pinBtn.classList.toggle('hidden', !isAdminRole());
      if (impBtn) impBtn.classList.toggle('hidden', !isAdminRole());
      if (rstBtn) rstBtn.classList.toggle('hidden', !isAdminRole());
      if (expBtn) expBtn.classList.toggle('hidden', isMemberRole());
      if (prtBtn) prtBtn.classList.remove('hidden');
      const mobToolsBtn = document.getElementById('mobile-tools-toggle');
      if (mobToolsBtn) mobToolsBtn.classList.toggle('hidden', isMemberRole());
      const drvSyncBtn = document.getElementById('header-drive-sync-btn');
      const drvCfgBtn = document.getElementById('header-drive-cfg-btn');
      if (drvSyncBtn) drvSyncBtn.classList.toggle('hidden', isMemberRole());
      if (drvCfgBtn) drvCfgBtn.classList.toggle('hidden', isMemberRole());
      updateDriveSyncButtonUI();
    }

    function toggleMobileHeaderTools() {
      const el = document.getElementById('mobile-header-tools');
      if (!el) return;
      el.classList.toggle('hidden');
      el.classList.toggle('flex');
    }

    function openRoleModal() {
      const sel = document.getElementById('role-select-input');
      const nameInp = document.getElementById('role-karyakarta-name');
      const pinInp = document.getElementById('role-pin-input');
      const errEl = document.getElementById('role-error-msg');
      sel.value = userSession.role;
      nameInp.value = userSession.role === 'karyakarta' ? (userSession.name || '') : '';
      pinInp.value = '';
      errEl.textContent = '';
      errEl.classList.add('hidden');
      onRoleSelectChange();
      const modal = document.getElementById('role-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeRoleModal() {
      const modal = document.getElementById('role-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function onRoleSelectChange() {
      const role = document.getElementById('role-select-input').value;
      const nameWrap = document.getElementById('role-name-wrap');
      const pinWrap = document.getElementById('role-pin-wrap');
      const hint = document.getElementById('role-pin-hint');
      if (role === 'member') {
        nameWrap.classList.add('hidden');
        pinWrap.classList.add('hidden');
      } else if (role === 'karyakarta') {
        nameWrap.classList.remove('hidden');
        pinWrap.classList.remove('hidden');
        hint.textContent = 'सर्व कार्यकर्त्यांसाठी समान असलेला कार्यकर्ता PIN टाका';
      } else {
        nameWrap.classList.add('hidden');
        pinWrap.classList.remove('hidden');
        hint.textContent = role === 'khajindar'
          ? 'खजिनदार व २ मदतनीसांसाठी समान PIN टाका (सर्व संकलन व हिशेब पाहण्यासाठी)'
          : 'अध्यक्ष / Admin PIN टाका (पूर्ण अधिकारांसाठी)';
      }
    }

    async function applyRoleChange() {
      const role = document.getElementById('role-select-input').value;
      const errEl = document.getElementById('role-error-msg');
      errEl.classList.add('hidden');

      if (role === 'member') {
        errEl.textContent = 'सदस्य म्हणून लॉगिन करण्यासाठी कृपया Logout करून मंजूर (Approved) मोबाईल नंबर व Password ने Login करा.';
        errEl.classList.remove('hidden');
        return;
      } else if (role === 'karyakarta') {
        const nm = document.getElementById('role-karyakarta-name').value.trim();
        if (!nm) {
          errEl.textContent = 'कृपया कार्यकर्त्याचे नाव टाका.';
          errEl.classList.remove('hidden');
          return;
        }
        const pin = document.getElementById('role-pin-input').value.trim();
        if (pin !== getKaryakartaPin() && pin !== getAdminPin()) {
          await fetchLatestFromDriveBeforeCreate();
        }
        const approved = findApprovedKaryakarta(nm);
        if (!approved) {
          errEl.textContent = `अमान्य कार्यकर्ता! '${nm}' हे नाव कार्यकर्ता यादीत (Karyakarta List) नाही. फक्त यादीतील कार्यकर्ते लॉगिन करू शकतात.`;
          errEl.classList.remove('hidden');
          return;
        }
        if (pin !== getKaryakartaPin() && pin !== getAdminPin()) {
          await fetchLatestFromDriveBeforeCreate();
        }
        if (pin !== getKaryakartaPin() && pin !== getAdminPin()) {
          errEl.textContent = 'चुकीचा कार्यकर्ता PIN!';
          errEl.classList.remove('hidden');
          return;
        }
        userSession = { loggedIn: true, role: 'karyakarta', name: nm };
      } else if (role === 'khajindar') {
        const pin = document.getElementById('role-pin-input').value.trim();
        if (pin !== getKhajindarPin() && pin !== getAdminPin()) {
          await fetchLatestFromDriveBeforeCreate();
        }
        if (pin !== getKhajindarPin() && pin !== getAdminPin()) {
          errEl.textContent = 'चुकीचा खजिनदार PIN!';
          errEl.classList.remove('hidden');
          return;
        }
        userSession = { loggedIn: true, role: 'khajindar', name: 'खजिनदार' };
      } else if (role === 'admin') {
        const pin = document.getElementById('role-pin-input').value.trim();
        if (pin !== getAdminPin()) {
          await fetchLatestFromDriveBeforeCreate();
        }
        if (pin !== getAdminPin()) {
          errEl.textContent = 'चुकीचा अध्यक्ष / Admin PIN!';
          errEl.classList.remove('hidden');
          return;
        }
        userSession = { loggedIn: true, role: 'admin', name: 'अध्यक्ष' };
      }

      saveUserSession();
      closeRoleModal();
      renderAll();
      showToast(`रोल बदलला: ${role === 'admin' ? 'अध्यक्ष / Admin' : role === 'khajindar' ? 'खजिनदार' : role === 'member' ? 'सदस्य (Member)' : 'कार्यकर्ता (' + userSession.name + ')'}`);
    }

        const SINDHUDURG_TALUKAS = [
      'कुडाळ (Kudal)',
      'मालवण (Malvan)',
      'सावंतवाडी (Sawantwadi)',
      'वेंगुर्ले (Vengurla)',
      'कणकवली (Kankavli)',
      'देवगड (Devgad)',
      'वैभववाडी (Vaibhavwadi)',
      'दोडामार्ग (Dodamarg)'
    ];

    function makeEmptyFamilyMember() {
      return {
        name: '',
        relation: '',
        age: '',
        gender: '',
        maritalStatus: '',
        mobile: '',
        education: '',
        occupation: '',
        sameAsMember: true,
        taluka: '',
        gav: '',
        address: '',
        area: ''
      };
    }

    function renderGenderOptions(selectedVal) {
      return `<option value="">-- लिंग निवडा --</option>
        <option value="Male" ${selectedVal === 'Male' ? 'selected' : ''}>पुरुष (Male)</option>
        <option value="Female" ${selectedVal === 'Female' ? 'selected' : ''}>महिला (Female)</option>
        <option value="Other" ${selectedVal === 'Other' ? 'selected' : ''}>इतर (Other)</option>`;
    }

    function renderMaritalStatusOptions(selectedVal) {
      return `<option value="">-- स्थिती निवडा --</option>
        <option value="Married" ${selectedVal === 'Married' ? 'selected' : ''}>विवाहित (Married)</option>
        <option value="Unmarried" ${selectedVal === 'Unmarried' ? 'selected' : ''}>अविवाहित (Unmarried)</option>
        <option value="Widowed" ${selectedVal === 'Widowed' ? 'selected' : ''}>विधवा / विधुर (Widowed)</option>
        <option value="Divorced" ${selectedVal === 'Divorced' ? 'selected' : ''}>घटस्फोटित (Divorced)</option>`;
    }

    function renderRelationOptions(currentValue) {
      const options = [
        ['स्वतः (Self)', 'स्वतः'],
        ['पती (Husband)', 'पती'],
        ['पत्नी (Wife)', 'पत्नी'],
        ['मुलगा (Son)', 'मुलगा'],
        ['मुलगी (Daughter)', 'मुलगी'],
        ['वडील (Father)', 'वडील'],
        ['आई (Mother)', 'आई'],
        ['भाऊ (Brother)', 'भाऊ'],
        ['बहीण (Sister)', 'बहीण'],
        ['आजोबा (Grandfather)', 'आजोबा'],
        ['आजी (Grandmother)', 'आजी'],
        ['सून (Daughter-in-law)', 'सून'],
        ['जावई (Son-in-law)', 'जावई'],
        ['इतर (Other)', 'इतर']
      ];
      const current = String(currentValue || '').trim();
      const known = options.some(([, value]) => value === current);
      const legacyOption = current && !known
        ? `<option value="${esc(current)}" selected>${esc(current)} (पूर्वी नोंदवलेले)</option>`
        : '';
      return `<option value="">नाते निवडा (Select relation)</option>${legacyOption}${options.map(([label, value]) =>
        `<option value="${esc(value)}" ${current === value ? 'selected' : ''}>${label}</option>`
      ).join('')}`;
    }

    let memberModeTab = ''; // '' | 'new' | 'registered'
    let newMemberFormOpen = false;
    let memberFormState = {
      fullName: '',
      age: '',
      gender: '',
      maritalStatus: '',
      mobile: '',
      taluka: '',
      gav: '',
      address: '',
      area: '',
      education: '',
      occupation: ''
    };
    let memberFormFamilyRows = [makeEmptyFamilyMember()];
    let regMemberSearchPhone = '';
    let regMemberFoundId = null;
    let regMemberEditMode = false;
    let regMemberEditDraft = null;
    let regMemberLookupError = '';

    function resetNewMemberFormState() {
      memberFormState = {
        fullName: '',
        age: '',
        gender: '',
        maritalStatus: '',
        mobile: '',
        taluka: '',
        gav: '',
        address: '',
        area: '',
        education: '',
        occupation: ''
      };
      memberFormFamilyRows = [makeEmptyFamilyMember()];
    }

    function setMemberModeTab(mode) {
      regMemberLookupError = '';
      if (mode === 'new') {
        memberModeTab = 'new';
        newMemberFormOpen = true;
        regMemberFoundId = null;
        regMemberEditMode = false;
        regMemberEditDraft = null;
        if (isMemberRole() && userSession.mobile && !memberFormState.mobile) {
          memberFormState.mobile = normMobile10(userSession.mobile);
        }
        if (isMemberRole() && userSession.name && !memberFormState.fullName) {
          memberFormState.fullName = userSession.name;
        }
      } else if (mode === 'registered') {
        memberModeTab = 'registered';
        newMemberFormOpen = false;
        regMemberEditMode = false;
        regMemberEditDraft = null;
      } else if (mode === 'cultural') {
        memberModeTab = 'cultural';
        newMemberFormOpen = false;
        regMemberEditMode = false;
        regMemberEditDraft = null;
      } else if (mode === 'student') {
        memberModeTab = 'student';
        newMemberFormOpen = false;
        regMemberEditMode = false;
        regMemberEditDraft = null;
      } else if (mode === 'sammelan') {
        memberModeTab = 'sammelan';
        newMemberFormOpen = false;
        regMemberEditMode = false;
        regMemberEditDraft = null;
        if (isMemberRole()) {
          const myMob = normMobile10(userSession.mobile);
          regMemberSearchPhone = myMob;
          const list = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
          const mine = list.find(p => isOwnMemberProfile(p));
          regMemberFoundId = mine ? mine.id : null;
        }
      } else if (mode === 'pay') {
        memberModeTab = 'pay';
        newMemberFormOpen = false;
        regMemberEditMode = false;
        regMemberEditDraft = null;
      } else if (mode === 'tnc') {
        memberModeTab = 'tnc';
        newMemberFormOpen = false;
        regMemberEditMode = false;
        regMemberEditDraft = null;
      } else {
        memberModeTab = '';
        newMemberFormOpen = false;
        regMemberEditMode = false;
        regMemberEditDraft = null;
      }
      renderAll();
      if (mode === 'new') {
        setTimeout(() => document.getElementById('mp-member-name')?.focus(), 40);
      }
    }

    function clearRegisteredSearch() {
      regMemberSearchPhone = '';
      regMemberFoundId = null;
      regMemberEditMode = false;
      regMemberEditDraft = null;
      regMemberLookupError = '';
      renderAll();
      setTimeout(() => document.getElementById('reg-member-phone-input')?.focus(), 40);
    }

    function updateMemberFormField(field, val) {
      memberFormState[field] = val;
    }

    function addMemberFormFamilyRow() {
      memberFormFamilyRows.push(makeEmptyFamilyMember());
      renderAll();
    }

    function removeMemberFormFamilyRow(idx) {
      if (memberFormFamilyRows.length <= 1) {
        memberFormFamilyRows = [makeEmptyFamilyMember()];
      } else {
        memberFormFamilyRows.splice(idx, 1);
      }
      renderAll();
    }

    function updateMemberFormFamilyRow(idx, field, val) {
      if (!memberFormFamilyRows[idx]) return;
      memberFormFamilyRows[idx][field] = val;
    }

    function toggleMemberFormFamilySame(idx, checked) {
      if (!memberFormFamilyRows[idx]) return;
      memberFormFamilyRows[idx].sameAsMember = !!checked;
      renderAll();
    }

    function resolveFamilyMemberLocation(fm, memberSource) {
      const useSame = fm.sameAsMember !== false;
      if (useSame) {
        return {
          taluka: String(memberSource.taluka || '').trim(),
          gav: String(memberSource.gav || '').trim(),
          address: String(memberSource.address || '').trim(),
          area: String(memberSource.area || '').trim()
        };
      }
      return {
        taluka: String(fm.taluka || '').trim(),
        gav: String(fm.gav || '').trim(),
        address: String(fm.address || '').trim(),
        area: String(fm.area || '').trim()
      };
    }

    function submitMemberFamilyDetails() {
      const fullName = String(memberFormState.fullName || '').trim();
      const age = String(memberFormState.age || '').trim();
      const mobile = String(memberFormState.mobile || '').trim();

      if (!fullName) {
        showToast("कृपया 'नाव (Name)' भरा", true);
        document.getElementById('mp-member-name')?.focus();
        return;
      }
      if (!age) {
        showToast("कृपया 'वय (Age)' भरा", true);
        document.getElementById('mp-member-age')?.focus();
        return;
      }
      if (!mobile) {
        showToast("कृपया 'मोबाईल क्रमांक (Mobile Number)' भरा", true);
        document.getElementById('mp-member-mobile')?.focus();
        return;
      }

      const taluka = String(memberFormState.taluka || '').trim();
      const gav = String(memberFormState.gav || '').trim();
      const address = String(memberFormState.address || '').trim();
      const area = String(memberFormState.area || '').trim();
      const education = String(memberFormState.education || '').trim();
      const occupation = String(memberFormState.occupation || '').trim();

      const memberObj = { taluka, gav, address, area };

      const cleanedFamily = memberFormFamilyRows
        .map(m => {
          const loc = resolveFamilyMemberLocation(m, memberObj);
          return {
            name: String(m.name || '').trim(),
            relation: String(m.relation || '').trim(),
            age: String(m.age || '').trim(),
            gender: String(m.gender || '').trim(),
            maritalStatus: String(m.maritalStatus || '').trim(),
            mobile: String(m.mobile || '').trim(),
            education: String(m.education || '').trim(),
            occupation: String(m.occupation || '').trim(),
            sameAsMember: m.sameAsMember !== false,
            taluka: loc.taluka,
            gav: loc.gav,
            address: loc.address,
            area: loc.area
          };
        })
        .filter(m => m.name !== '');

      if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];
      const normMemMob = normMobile10(mobile);
      const existingFam = findRegisteredFamilyMember(normMemMob, fullName, age);
      if (existingFam) {
        showToast(`⚠️ You are already registered! "${existingFam.familyMember.name || fullName}" हे आधीच ${existingFam.primaryName} (${existingFam.membershipId || 'Member'}) यांच्या कुटुंबात नोंदणीकृत आहेत.`, true);
        return;
      }
      const dupMem = state.memberProfiles.find(p =>
        (normMemMob && normMemMob.length === 10 && normMobile10(p.mobile) === normMemMob) ||
        String(p.fullName || '').trim().toLowerCase() === fullName.toLowerCase()
      );
      if (dupMem && !window._confirmDupMemberBypass) {
        window._confirmDupMemberBypass = true;
        openConfirmModal(
          '⚠️ डुप्लिकेट सदस्य नोंदणी तपासणी',
          `"${dupMem.fullName}" (मोबाईल: ${dupMem.mobile || '-'}) हे आधीच सदस्य निर्देशिकेत नोंदवलेले आहेत. तरीही नवीन नोंदणी करायची का?`,
          () => {
            submitMemberFamilyDetails();
          }
        );
        return;
      }
      window._confirmDupMemberBypass = false;
      const nowTs = Date.now();
      state.memberProfiles.push({
        id: uid('MP'),
        fullName,
        age,
        gender: String(memberFormState.gender || '').trim(),
        maritalStatus: String(memberFormState.maritalStatus || '').trim(),
        mobile,
        taluka,
        gav,
        address,
        area,
        education,
        occupation,
        familyMembers: cleanedFamily,
        submittedAt: new Date().toLocaleString('mr-IN'),
        createdAt: nowTs,
        updatedAt: nowTs
      });

      saveState();
      resetNewMemberFormState();
      renderAll();
      showToast('✔ नवीन सदस्य नोंदणी यशस्वी झाली!');
    }

    function normalizePhoneDigits(val) {
      const d = String(val || '').replace(/\D/g, '');
      return d.length > 10 ? d.slice(-10) : d;
    }

    function setRegMemberSearchPhone(val) {
      regMemberSearchPhone = val;
    }

    function searchRegisteredMemberByPhone() {
      const raw = String(regMemberSearchPhone || '').trim();
      const targetDigits = normalizePhoneDigits(raw);
      regMemberEditMode = false;
      regMemberEditDraft = null;
      regMemberLookupError = '';

      if (!targetDigits || targetDigits.length < 6) {
        regMemberFoundId = null;
        regMemberLookupError = 'कृपया वैध १० अंकी मोबाईल / संपर्क क्रमांक टाका.';
        renderAll();
        return;
      }

      const list = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
      const found = list.find(p => {
        const pDigits = normalizePhoneDigits(p.mobile);
        if (pDigits && pDigits === targetDigits) return true;
        return Array.isArray(p.familyMembers) && p.familyMembers.some(f => {
          const fDigits = normalizePhoneDigits(f.mobile);
          return fDigits && fDigits === targetDigits;
        });
      });

      if (!found) {
        regMemberFoundId = null;
        regMemberLookupError = `'${raw}' या संपर्क क्रमांकाची नोंद सापडली नाही.`;
        renderAll();
        return;
      }

      regMemberFoundId = found.id;
      renderAll();
    }

    function isOwnMemberProfile(profile) {
      if (!profile) return false;
      if (!isMemberRole()) return true;
      const myMob = normMobile10(userSession.mobile);
      if (!myMob || myMob.length < 10) return false;
      if (normMobile10(profile.mobile) === myMob) return true;
      return Array.isArray(profile.familyMembers) && profile.familyMembers.some(f => normMobile10(f.mobile) === myMob);
    }

    function startEditRegisteredMember(id) {
      const list = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
      const target = list.find(p => p.id === id);
      if (!target) return;
      if (isMemberRole() && !isOwnMemberProfile(target)) {
        showToast('तुम्ही फक्त तुमच्या स्वतःच्या मोबाईल नंबरवरील कुटुंबाची माहिती एडिट करू शकता.', true);
        return;
      }

      regMemberEditDraft = {
        id: target.id,
        fullName: target.fullName || '',
        age: target.age || '',
        gender: target.gender || '',
        maritalStatus: target.maritalStatus || '',
        mobile: target.mobile || '',
        taluka: target.taluka || '',
        gav: target.gav || '',
        address: target.address || '',
        area: target.area || '',
        education: target.education || '',
        occupation: target.occupation || '',
        familyMembers: Array.isArray(target.familyMembers) && target.familyMembers.length > 0
          ? target.familyMembers.map(f => ({
              ...makeEmptyFamilyMember(),
              ...f,
              sameAsMember: f.sameAsMember !== undefined ? !!f.sameAsMember : true
            }))
          : [makeEmptyFamilyMember()]
      };
      regMemberEditMode = true;
      renderAll();
    }

    function cancelEditRegisteredMember() {
      regMemberEditMode = false;
      regMemberEditDraft = null;
      renderAll();
    }

    function updateRegEditDraftField(field, val) {
      if (!regMemberEditDraft) return;
      regMemberEditDraft[field] = val;
    }

    function addRegEditFamilyRow() {
      if (!regMemberEditDraft) return;
      regMemberEditDraft.familyMembers.push(makeEmptyFamilyMember());
      renderAll();
    }

    function removeRegEditFamilyRow(idx) {
      if (!regMemberEditDraft) return;
      if (regMemberEditDraft.familyMembers.length <= 1) {
        regMemberEditDraft.familyMembers = [makeEmptyFamilyMember()];
      } else {
        regMemberEditDraft.familyMembers.splice(idx, 1);
      }
      renderAll();
    }

    function updateRegEditFamilyRow(idx, field, val) {
      if (!regMemberEditDraft || !regMemberEditDraft.familyMembers[idx]) return;
      regMemberEditDraft.familyMembers[idx][field] = val;
    }

    function toggleRegEditFamilySame(idx, checked) {
      if (!regMemberEditDraft || !regMemberEditDraft.familyMembers[idx]) return;
      regMemberEditDraft.familyMembers[idx].sameAsMember = !!checked;
      renderAll();
    }

    function saveEditedRegisteredMember() {
      if (!regMemberEditDraft) return;
      const fullName = String(regMemberEditDraft.fullName || '').trim();
      const age = String(regMemberEditDraft.age || '').trim();
      const mobile = String(regMemberEditDraft.mobile || '').trim();

      if (!fullName || !mobile) {
        showToast('कृपया नाव व मोबाईल क्रमांक भरा', true);
        return;
      }

      if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];
      const list = state.memberProfiles;
      const idx = list.findIndex(p => String(p.id) === String(regMemberEditDraft.id));
      if (idx === -1) {
        showToast('सदस्य नोंद सापडली नाही — कृपया पुन्हा शोधा', true);
        return;
      }
      if (isMemberRole() && !isOwnMemberProfile(list[idx])) {
        showToast('तुम्ही फक्त तुमच्या स्वतःच्या मोबाईल नंबरवरील कुटुंबाची माहिती एडिट करू शकता.', true);
        return;
      }

      const taluka = String(regMemberEditDraft.taluka || '').trim();
      const gav = String(regMemberEditDraft.gav || '').trim();
      const address = String(regMemberEditDraft.address || '').trim();
      const area = String(regMemberEditDraft.area || '').trim();
      const memberObj = { taluka, gav, address, area };

      const cleanedFamily = (regMemberEditDraft.familyMembers || [])
        .map(m => {
          const loc = resolveFamilyMemberLocation(m, memberObj);
          return {
            name: String(m.name || '').trim(),
            relation: String(m.relation || '').trim(),
            age: String(m.age || '').trim(),
            gender: String(m.gender || '').trim(),
            maritalStatus: String(m.maritalStatus || '').trim(),
            mobile: String(m.mobile || '').trim(),
            education: String(m.education || '').trim(),
            occupation: String(m.occupation || '').trim(),
            sameAsMember: m.sameAsMember !== false,
            taluka: loc.taluka,
            gav: loc.gav,
            address: loc.address,
            area: loc.area
          };
        })
        .filter(m => m.name !== '');

      list[idx] = {
        ...list[idx],
        fullName,
        age,
        gender: String(regMemberEditDraft.gender || '').trim(),
        maritalStatus: String(regMemberEditDraft.maritalStatus || '').trim(),
        mobile,
        taluka,
        gav,
        address,
        area,
        education: String(regMemberEditDraft.education || '').trim(),
        occupation: String(regMemberEditDraft.occupation || '').trim(),
        familyMembers: cleanedFamily,
        updatedAt: Date.now()
      };

      state.memberProfiles = list;
      regMemberFoundId = list[idx].id;
      saveState();
      regMemberEditMode = false;
      regMemberEditDraft = null;
      renderAll();
      showToast('✔ सदस्याची माहिती सेव्ह झाली!');
      setTimeout(() => syncWithGoogleDrive(true), 200);
    }

    function renderTalukaOptions(selectedVal) {
      return `<option value="">-- तालुका निवडा --</option>` +
        SINDHUDURG_TALUKAS.map(t => `<option value="${esc(t)}" ${selectedVal === t ? 'selected' : ''}>${esc(t)}</option>`).join('');
    }

    function renderFamilyLocationSection(fm, idx, isEditMode) {
      const sameChecked = fm.sameAsMember !== false;
      const toggleFn = isEditMode ? `toggleRegEditFamilySame(${idx}, this.checked)` : `toggleMemberFormFamilySame(${idx}, this.checked)`;
      const updFn = (field, expr) => isEditMode
        ? `updateRegEditFamilyRow(${idx}, '${field}', ${expr})`
        : `updateMemberFormFamilyRow(${idx}, '${field}', ${expr})`;

      return `
        <div class="pt-2.5 border-t border-stone-200/80 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <label class="inline-flex items-center gap-2 text-xs font-semibold text-navy cursor-pointer">
              <input type="checkbox" ${sameChecked ? 'checked' : ''} onchange="${toggleFn}" class="rounded border-stone-300 text-navy" />
              <span>सदस्याप्रमाणेच तालुका, गाव, निवासी पत्ता व Area (Same as Member)</span>
            </label>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              sameChecked
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-amber-50 text-amber-900 border border-amber-200'
            }">
              ${sameChecked ? '✔ सदस्याप्रमाणेच' : '✎ वेगळी माहिती'}
            </span>
          </div>
          ${sameChecked
            ? `<p class="text-[11px] text-gray-500">मुख्य सदस्याची गाव, पत्ता, तालुका व Area माहिती आपोआप लागू होईल (पुन्हा भरण्याची गरज नाही).</p>`
            : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
                <div>
                  <label class="block text-[11px] font-medium text-gray-700 mb-1">तालुका (सिंधुदुर्ग)</label>
                  <select onchange="${updFn('taluka', 'this.value')}" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                    ${renderTalukaOptions(fm.taluka)}
                  </select>
                </div>
                <div>
                  <label class="block text-[11px] font-medium text-gray-700 mb-1">गाव (Gav)</label>
                  <input type="text" value="${esc(fm.gav)}" placeholder="मूळ गाव" oninput="${updFn('gav', 'this.value')}"
                    class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block text-[11px] font-medium text-gray-700 mb-1">परिसर / विभाग (Area)</label>
                  <input type="text" value="${esc(fm.area)}" placeholder="उदा. पालडी / नवरंगपुरा" oninput="${updFn('area', 'this.value')}"
                    class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div class="sm:col-span-2 lg:col-span-3">
                  <label class="block text-[11px] font-medium text-gray-700 mb-1">निवासी पत्ता (Resident Address)</label>
                  <input type="text" value="${esc(fm.address)}" placeholder="निवासी पत्ता" oninput="${updFn('address', 'this.value')}"
                    class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
              </div>`
          }
        </div>
      `;
    }

    function renderNewMemberRegistrationForm() {
      if (!newMemberFormOpen) return '';

      const famRowsHtml = memberFormFamilyRows.map((fm, idx) => `
        <div class="p-3.5 sm:p-4 rounded-xl bg-stone-50/90 border border-stone-200 space-y-3">
          <div class="flex items-center justify-between gap-2 pb-2 border-b border-stone-200/80">
            <span class="text-xs font-bold text-navy">👨‍👩‍👧‍👦 कुटुंब सदस्य #${idx + 1}</span>
            <button type="button" onclick="removeMemberFormFamilyRow(${idx})" title="कुटुंब सदस्य काढा (Remove Family Member)"
              class="px-2.5 py-1 text-xs font-semibold text-red-600 bg-white border border-red-200 rounded-lg hover:bg-red-50">
              🗑️ काढा
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">नाव (Name) *</label>
              <input type="text" value="${esc(fm.name)}" placeholder="सदस्याचे पूर्ण नाव"
                oninput="updateMemberFormFamilyRow(${idx}, 'name', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">सदस्यासोबत नाते (Relation with Member) *</label>
              <select onchange="updateMemberFormFamilyRow(${idx}, 'relation', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                ${renderRelationOptions(fm.relation)}
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">वय (Age — फक्त वर्षे)</label>
              <input type="number" min="0" max="120" value="${esc(fm.age)}" placeholder="उदा. 34"
                oninput="updateMemberFormFamilyRow(${idx}, 'age', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">लिंग (Gender)</label>
              <select onchange="updateMemberFormFamilyRow(${idx}, 'gender', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                ${renderGenderOptions(fm.gender)}
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">वैवाहिक स्थिती (Marital Status)</label>
              <select onchange="updateMemberFormFamilyRow(${idx}, 'maritalStatus', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                ${renderMaritalStatusOptions(fm.maritalStatus)}
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">मोबाईल क्रमांक (Mobile Number)</label>
              <input type="tel" value="${esc(fm.mobile)}" placeholder="१० अंकी मोबाईल नंबर"
                oninput="updateMemberFormFamilyRow(${idx}, 'mobile', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">शिक्षण (Education)</label>
              <input type="text" value="${esc(fm.education)}" placeholder="उदा. B.Com / B.E. / HSC"
                oninput="updateMemberFormFamilyRow(${idx}, 'education', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-[11px] font-medium text-gray-700 mb-1">व्यवसाय / नोकरी (Occupation)</label>
              <input type="text" value="${esc(fm.occupation)}" placeholder="व्यवसाय किंवा नोकरी"
                oninput="updateMemberFormFamilyRow(${idx}, 'occupation', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
          </div>

          ${renderFamilyLocationSection(fm, idx, false)}
        </div>
      `).join('');

      return `
        <div class="p-4 sm:p-5 rounded-xl border border-stone-200 bg-white space-y-5">
          <div class="pb-2.5 border-b border-stone-200">
            <h3 class="text-sm sm:text-base font-bold text-navy">👤 मुख्य सदस्याची माहिती (Primary Member Details)</h3>
            <p class="text-[11px] text-gray-500 mt-0.5">* चिन्हांकित माहिती भरणे आवश्यक आहे. गाव व पत्ता कुटुंबासाठी आपोआप लागू होईल.</p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">नाव (Name) *</label>
              <input id="mp-member-name" type="text" value="${esc(memberFormState.fullName)}" placeholder="सदस्याचे पूर्ण नाव"
                oninput="updateMemberFormField('fullName', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">वय (Age — फक्त वर्षे) *</label>
              <input id="mp-member-age" type="number" min="0" max="120" value="${esc(memberFormState.age)}" placeholder="उदा. 42"
                oninput="updateMemberFormField('age', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">लिंग (Gender)</label>
              <select onchange="updateMemberFormField('gender', this.value)" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                <option value="">-- लिंग निवडा --</option>
                <option value="Male" ${memberFormState.gender === 'Male' ? 'selected' : ''}>पुरुष (Male)</option>
                <option value="Female" ${memberFormState.gender === 'Female' ? 'selected' : ''}>महिला (Female)</option>
                <option value="Other" ${memberFormState.gender === 'Other' ? 'selected' : ''}>इतर (Other)</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">वैवाहिक स्थिती (Marital Status)</label>
              <select onchange="updateMemberFormField('maritalStatus', this.value)" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                <option value="">-- स्थिती निवडा --</option>
                <option value="Married" ${memberFormState.maritalStatus === 'Married' ? 'selected' : ''}>विवाहित (Married)</option>
                <option value="Unmarried" ${memberFormState.maritalStatus === 'Unmarried' ? 'selected' : ''}>अविवाहित (Unmarried)</option>
                <option value="Widowed" ${memberFormState.maritalStatus === 'Widowed' ? 'selected' : ''}>विधवा / विधुर (Widowed)</option>
                <option value="Divorced" ${memberFormState.maritalStatus === 'Divorced' ? 'selected' : ''}>घटस्फोटित (Divorced)</option>
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">मोबाईल क्रमांक (Mobile Number) *</label>
              <input id="mp-member-mobile" type="tel" value="${esc(memberFormState.mobile)}" placeholder="१० अंकी मोबाईल नंबर"
                oninput="updateMemberFormField('mobile', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">तालुका (सिंधुदुर्ग)</label>
              <select id="mp-member-taluka" onchange="updateMemberFormField('taluka', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                ${renderTalukaOptions(memberFormState.taluka)}
              </select>
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">गाव (Gav)</label>
              <input id="mp-member-gav" type="text" value="${esc(memberFormState.gav)}" placeholder="मूळ गाव"
                oninput="updateMemberFormField('gav', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">परिसर / विभाग (Area)</label>
              <input id="mp-member-area" type="text" value="${esc(memberFormState.area)}" placeholder="उदा. पालडी / नवरंगपुरा"
                oninput="updateMemberFormField('area', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div class="sm:col-span-2 lg:col-span-3">
              <label class="block text-xs font-semibold text-gray-700 mb-1">निवासी पत्ता (Resident Address)</label>
              <input id="mp-member-address" type="text" value="${esc(memberFormState.address)}" placeholder="संपूर्ण निवासी पत्ता"
                oninput="updateMemberFormField('address', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div>
              <label class="block text-xs font-semibold text-gray-700 mb-1">शिक्षण (Education)</label>
              <input id="mp-member-education" type="text" value="${esc(memberFormState.education)}" placeholder="उदा. B.Com / B.E. / Diploma"
                oninput="updateMemberFormField('education', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs font-semibold text-gray-700 mb-1">व्यवसाय / नोकरी (Occupation)</label>
              <input id="mp-member-occupation" type="text" value="${esc(memberFormState.occupation)}" placeholder="व्यवसाय किंवा नोकरीचा तपशील"
                oninput="updateMemberFormField('occupation', this.value)"
                class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
            </div>
          </div>

          <div class="space-y-3 pt-3 border-t border-stone-200">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span class="text-xs sm:text-sm font-bold text-navy">कुटुंबातील सदस्य (Family Members)</span>
                <span class="text-[11px] text-gray-500 ml-1.5">(${memberFormFamilyRows.length})</span>
              </div>
              <button type="button" onclick="addMemberFormFamilyRow()" title="नवीन कुटुंब सदस्य जोडा (Add Family Member)"
                class="px-3.5 py-1.5 text-xs font-semibold text-navy bg-navy-subtle border border-navy/25 rounded-lg hover:bg-navy hover:text-white transition">
                ➕ कुटुंब सदस्य जोडा
              </button>
            </div>
            <div class="space-y-3">
              ${famRowsHtml}
            </div>
          </div>

          <div class="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100">
            <span class="text-[11px] text-gray-500">नोंदणी झाल्यावर नोंदणीकृत मोबाईल नंबरने कधीही पाहता व एडिट करता येईल.</span>
            <button type="button" onclick="submitMemberFamilyDetails()" title="माहिती सेव्ह करा (Save Registration)"
              class="w-full sm:w-auto px-6 py-2.5 text-sm font-bold text-white bg-navy rounded-lg hover:bg-navy-light shadow-xs">
              💾 माहिती सेव्ह करा (Submit)
            </button>
          </div>
        </div>
      `;
    }

    function renderRegisteredMemberLookupView() {
      const list = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
      const myMob = normMobile10(userSession.mobile);
      const found = isMemberRole()
        ? (list.find(p => isOwnMemberProfile(p)) || null)
        : (regMemberFoundId ? list.find(p => p.id === regMemberFoundId) : null);

      const ownHeaderCardHtml = '';

      let detailsCardHtml = '';
      if (!isMemberRole() && found && !regMemberEditMode) {
        const famList = Array.isArray(found.familyMembers) ? found.familyMembers : [];
        detailsCardHtml = `
          <div class="p-4 sm:p-5 rounded-xl border border-stone-200 bg-white space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-200">
              <div>
                <h3 class="text-base font-bold text-navy">${esc(found.fullName)}</h3>
                <p class="text-xs text-gray-500">मोबाईल: <strong>${esc(found.mobile)}</strong> • वय: <strong>${esc(found.age || '-')}</strong> वर्षे</p>
              </div>
              <button type="button" onclick="startEditRegisteredMember('${found.id}')" title="माहिती एडिट करा (Edit Details)"
                class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded-lg hover:bg-navy-light shadow-xs">
                ✏️ Edit
              </button>
            </div>
          </div>
        `;
      } else if (found && regMemberEditMode && regMemberEditDraft) {
        const draftFamHtml = (regMemberEditDraft.familyMembers || []).map((fm, idx) => `
          <div class="p-3.5 sm:p-4 rounded-xl bg-stone-50 border border-stone-200 space-y-3">
            <div class="flex items-center justify-between gap-2 pb-2 border-b border-stone-200/80">
              <span class="text-xs font-bold text-navy">👨‍👩‍👧‍👦 कुटुंब सदस्य #${idx + 1}</span>
              <button type="button" onclick="removeRegEditFamilyRow(${idx})" title="कुटुंब सदस्य काढा (Remove Family Member)"
                class="px-2.5 py-1 text-xs font-semibold text-red-600 bg-white border border-red-200 rounded-lg hover:bg-red-50">
                🗑️ काढा
              </button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">नाव (Name) *</label>
                <input type="text" value="${esc(fm.name)}" oninput="updateRegEditFamilyRow(${idx}, 'name', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">सदस्यासोबत नाते (Relation with Member) *</label>
                <select onchange="updateRegEditFamilyRow(${idx}, 'relation', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  ${renderRelationOptions(fm.relation)}
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">वय (Age)</label>
                <input type="number" min="0" max="120" value="${esc(fm.age)}" oninput="updateRegEditFamilyRow(${idx}, 'age', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">लिंग (Gender)</label>
                <select onchange="updateRegEditFamilyRow(${idx}, 'gender', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  ${renderGenderOptions(fm.gender)}
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">वैवाहिक स्थिती (Marital Status)</label>
                <select onchange="updateRegEditFamilyRow(${idx}, 'maritalStatus', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  ${renderMaritalStatusOptions(fm.maritalStatus)}
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">मोबाईल क्रमांक (Mobile Number)</label>
                <input type="tel" value="${esc(fm.mobile)}" oninput="updateRegEditFamilyRow(${idx}, 'mobile', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">शिक्षण (Education)</label>
                <input type="text" value="${esc(fm.education)}" oninput="updateRegEditFamilyRow(${idx}, 'education', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">व्यवसाय / नोकरी (Occupation)</label>
                <input type="text" value="${esc(fm.occupation)}" oninput="updateRegEditFamilyRow(${idx}, 'occupation', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
            </div>
            ${renderFamilyLocationSection(fm, idx, true)}
          </div>
        `).join('');

        detailsCardHtml = `
          <div class="p-4 sm:p-5 rounded-xl border-2 border-navy bg-[#FFFDF9] space-y-4 shadow-md">
            <div class="flex items-center justify-between gap-2 pb-3 border-b border-stone-200">
              <h3 class="text-base font-bold text-navy">✏️ स्वतःच्या कुटुंबाची माहिती एडिट करा (Edit Own Family Details)</h3>
              <button type="button" onclick="cancelEditRegisteredMember()" title="बदल रद्द करा (Cancel)"
                class="px-3 py-1.5 text-xs font-semibold text-gray-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-100">
                ✕ रद्द करा
              </button>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">नाव (Name) *</label>
                <input type="text" value="${esc(regMemberEditDraft.fullName)}" oninput="updateRegEditDraftField('fullName', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">वय (Age) *</label>
                <input type="number" min="0" max="120" value="${esc(regMemberEditDraft.age)}" oninput="updateRegEditDraftField('age', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">लिंग (Gender)</label>
                <select onchange="updateRegEditDraftField('gender', this.value)" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  <option value="">-- लिंग निवडा --</option>
                  <option value="Male" ${regMemberEditDraft.gender === 'Male' ? 'selected' : ''}>पुरुष (Male)</option>
                  <option value="Female" ${regMemberEditDraft.gender === 'Female' ? 'selected' : ''}>महिला (Female)</option>
                  <option value="Other" ${regMemberEditDraft.gender === 'Other' ? 'selected' : ''}>इतर (Other)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">वैवाहिक स्थिती (Marital Status)</label>
                <select onchange="updateRegEditDraftField('maritalStatus', this.value)" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  <option value="">-- स्थिती निवडा --</option>
                  <option value="Married" ${regMemberEditDraft.maritalStatus === 'Married' ? 'selected' : ''}>विवाहित (Married)</option>
                  <option value="Unmarried" ${regMemberEditDraft.maritalStatus === 'Unmarried' ? 'selected' : ''}>अविवाहित (Unmarried)</option>
                  <option value="Widowed" ${regMemberEditDraft.maritalStatus === 'Widowed' ? 'selected' : ''}>विधवा / विधुर (Widowed)</option>
                  <option value="Divorced" ${regMemberEditDraft.maritalStatus === 'Divorced' ? 'selected' : ''}>घटस्फोटित (Divorced)</option>
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">मोबाईल क्रमांक (Mobile Number) *</label>
                <input type="tel" value="${esc(regMemberEditDraft.mobile)}" ${isMemberRole() ? 'readonly' : ''} oninput="updateRegEditDraftField('mobile', this.value)"
                  class="w-full px-3 py-2 text-sm ${isMemberRole() ? 'bg-stone-100 text-gray-600 cursor-not-allowed' : 'bg-white'} border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">तालुका (सिंधुदुर्ग)</label>
                <select onchange="updateRegEditDraftField('taluka', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  ${renderTalukaOptions(regMemberEditDraft.taluka)}
                </select>
              </div>
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">गाव (Gav)</label>
                <input type="text" value="${esc(regMemberEditDraft.gav)}" oninput="updateRegEditDraftField('gav', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-700 mb-1">परिसर / विभाग (Area)</label>
                <input type="text" value="${esc(regMemberEditDraft.area)}" oninput="updateRegEditDraftField('area', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div class="sm:col-span-2 lg:col-span-3">
                <label class="block text-xs font-semibold text-gray-700 mb-1">निवासी पत्ता (Resident Address)</label>
                <input type="text" value="${esc(regMemberEditDraft.address)}" oninput="updateRegEditDraftField('address', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-semibold text-gray-700 mb-1">शिक्षण (Education)</label>
                <input type="text" value="${esc(regMemberEditDraft.education)}" oninput="updateRegEditDraftField('education', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div class="sm:col-span-2">
                <label class="block text-xs font-semibold text-gray-700 mb-1">व्यवसाय / नोकरी (Occupation)</label>
                <input type="text" value="${esc(regMemberEditDraft.occupation)}" oninput="updateRegEditDraftField('occupation', this.value)"
                  class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
            </div>

            <div class="space-y-3 pt-2 border-t border-stone-200">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-navy">कुटुंबातील सदस्य (Family Members)</span>
                <button type="button" onclick="addRegEditFamilyRow()" title="कुटुंब सदस्य जोडा (Add Family Member)"
                  class="px-3 py-1.5 text-xs font-semibold text-navy bg-navy-subtle border border-navy/25 rounded-lg hover:bg-navy hover:text-white transition">
                  ➕ कुटुंब सदस्य जोडा
                </button>
              </div>
              <div class="space-y-3">
                ${draftFamHtml}
              </div>
            </div>

            <div class="flex justify-end gap-2 pt-2">
              <button type="button" onclick="cancelEditRegisteredMember()" title="बदल रद्द करा (Cancel)"
                class="px-4 py-2 text-xs font-semibold text-gray-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-100">
                ✕ रद्द करा
              </button>
              <button type="button" onclick="saveEditedRegisteredMember()" title="बदल सेव्ह करा (Save Changes)"
                class="px-5 py-2 text-xs font-bold text-white bg-navy rounded-lg hover:bg-navy-light shadow-xs">
                💾 बदल सेव्ह करा (Save)
              </button>
            </div>
          </div>
        `;
      }

      if (isMemberRole()) {
        return `
          <div class="space-y-4">
            ${detailsCardHtml}
          </div>
        `;
      }

      return `
        <div class="space-y-4">
          <div class="p-4 sm:p-5 rounded-xl bg-stone-50 border border-stone-200 space-y-2.5">
            <label class="block text-xs font-bold text-navy">नोंदणीकृत संपर्क क्रमांक टाका (Registered Contact Number) *</label>
            <div class="flex flex-col sm:flex-row gap-2.5">
              <input id="reg-member-phone-input" type="tel" value="${esc(regMemberSearchPhone)}"
                placeholder="१० अंकी मोबाईल / संपर्क क्रमांक टाका"
                oninput="setRegMemberSearchPhone(this.value)"
                onkeydown="if(event.key==='Enter') searchRegisteredMemberByPhone()"
                class="flex-1 px-3.5 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              <div class="flex gap-2">
                <button type="button" onclick="searchRegisteredMemberByPhone()" title="संपर्क क्रमांकावरून माहिती शोधा (Search)"
                  class="flex-1 sm:flex-initial px-5 py-2 text-sm font-bold text-white bg-navy rounded-lg hover:bg-navy-light shadow-xs whitespace-nowrap">
                  🔍 माहिती पहा (Search)
                </button>
                ${regMemberSearchPhone || regMemberFoundId || regMemberLookupError ? `
                <button type="button" onclick="clearRegisteredSearch()" title="शोध साफ करा (Clear)"
                  class="px-3 py-2 text-xs font-semibold text-gray-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-100 whitespace-nowrap">
                  ✕ साफ करा
                </button>` : ''}
              </div>
            </div>
            ${regMemberLookupError ? `<p class="text-xs text-red-600 font-semibold">${esc(regMemberLookupError)}</p>` : ''}
          </div>
          ${detailsCardHtml}
        </div>
      `;
    }


    function buildSammelanNirdeshikaHTML() {
      let qrImgHtml = '';
      try {
        if (typeof qrcode === 'function') {
          const qr = qrcode(0, 'M');
          qr.addData('Sindhudurg Mitra Mandal Trust, Ahmedabad - 20ve Varshik Sneh Sammelan 2027 (24 Jan 2027, Narottam Zaveri Hall, Paldi)');
          qr.make();
          qrImgHtml = qr.createImgTag(3, 4).replace('<img ', '<img alt="QR Code" class="w-20 h-20 sm:w-24 sm:h-24 object-contain" ');
        }
      } catch (e) {}

      return `
        <div id="sammelan-nirdeshika-card" class="bg-white border-2 border-gray-800 rounded-xl p-3 sm:p-5 shadow-sm text-gray-900 space-y-3">
          <div class="border border-gray-700 rounded-lg p-3 sm:p-5 space-y-3.5">
            <!-- Header Row -->
            <div class="flex flex-col sm:flex-row items-center justify-between gap-3 pb-3 border-b border-gray-300">
              <div class="flex flex-col items-center shrink-0">
                <div class="w-16 h-16 sm:w-20 sm:h-20 rounded-full border-2 border-gray-800 p-1 bg-white">
                  <img src="${OFFICIAL_LOGO_URL}" alt="सिंधुदुर्ग मित्र मंडळ लोगो" class="w-full h-full object-contain rounded-full" />
                </div>
                <span class="mt-1 px-2 py-0.5 text-[10px] font-bold border border-gray-700 rounded">अहमदाबाद.</span>
              </div>

              <div class="text-center flex-1 space-y-1">
                <h2 class="text-xl sm:text-3xl font-extrabold tracking-tight text-gray-900">सिंधुदुर्ग मित्र मंडळ ट्रस्ट</h2>
                <div class="inline-block px-5 py-0.5 text-xs sm:text-sm font-bold border-2 border-gray-800 rounded-full">अहमदाबाद.</div>
                <div>
                  <span class="inline-block px-3 py-0.5 text-[11px] sm:text-xs font-semibold border border-gray-700 bg-gray-50">
                    Reg. No. F/23245/Ahmedabad. Dt. 30-10-2026
                  </span>
                </div>
                <div class="pt-1">
                  <span class="inline-block px-4 py-1 text-sm sm:text-lg font-extrabold border-y-2 border-gray-900 bg-gray-100">
                    २० वे वार्षिक स्नेह संमेलन
                  </span>
                </div>
              </div>

              <div class="shrink-0 flex flex-col items-center">
                <div class="p-1 border border-gray-700 rounded bg-white">
                  ${qrImgHtml || '<div class="w-20 h-20 flex items-center justify-center text-[10px] text-gray-500 border border-dashed border-gray-400">QR Code</div>'}
                </div>
              </div>
            </div>

            <!-- Date & Venue Box -->
            <div class="border-2 border-gray-800 rounded-md p-2.5 sm:p-3 bg-gray-50/70 text-xs sm:text-sm space-y-1">
              <div><strong>दिनांक व वेळ :</strong> २४ जानेवारी २०२७, रविवार, दुपारी १-०० वाजता</div>
              <div><strong>स्थळ :</strong> “नरोत्तम झवेरी हॉल”, पालडी पोलीस चौकीजवळ, म्युझियम रोड, भक्ताचार्य रोड, कोचरब, पालडी, अहमदाबाद - ३८०००६.</div>
            </div>

            <!-- Greeting Paragraph -->
            <div class="text-xs sm:text-sm leading-relaxed space-y-1.5">
              <div class="font-bold">श्री रा. रा.,</div>
              <p>
                सिंधुदुर्ग मित्र मंडळ ट्रस्ट चा वार्षिक स्नेहसंमेलनाचा कार्यक्रम दि. <strong>२४ जानेवारी २०२७, रविवारी दुपारी २-०० वाजता</strong> “नरोत्तम झवेरी हॉल”, पालडी, अहमदाबाद येथे आयोजित करण्यात येणार आहे. सर्व समाज बांधवांनी आपल्या कुटुंबासह उपस्थित राहून कार्यक्रम आनंद, उत्साहाने व शांतीने पार पाडण्यास सहकार्य द्यावे ही नम्र विनंती.
              </p>
            </div>

            <!-- Program Outline -->
            <div class="space-y-1.5">
              <h4 class="text-xs sm:text-sm font-extrabold border-b border-gray-400 pb-0.5 inline-block">कार्यक्रमाची रूपरेषा</h4>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs sm:text-sm">
                <div>(१) कार्यक्रमाचा प्रारंभ - दीप प्रागट्य व स्मरणांजली</div>
                <div>(४) सांस्कृतिक कार्यक्रम व बक्षीस समारंभ</div>
                <div>(२) प्रमुख पाहुणे व वरिष्ठ नागरिकांचे स्वागत व संभाषण</div>
                <div>(५) हळदीकुंकूचा कार्यक्रम</div>
                <div>(३) शालेय विद्यार्थ्यांचा सत्कार व बक्षीस समारंभ</div>
                <div>(६) अल्पाहार</div>
              </div>
            </div>

            <!-- Instructions -->
            <div class="space-y-1.5">
              <h4 class="text-xs sm:text-sm font-extrabold border-b border-gray-400 pb-0.5 inline-block">सूचना</h4>
              <ol class="space-y-1.5 text-xs sm:text-sm leading-relaxed">
                <li><strong>(१)</strong> कार्यक्रमास वेळेवर हजर राहावे.</li>
                <li><strong>(२)</strong> कोणत्याही कार्यक्रमात फेरबदल करण्याचा हक्क समाजाचा राहील.</li>
                <li><strong>(३)</strong> वार्षिक वर्गणी <strong>५००/- रुपये</strong> आहे, त्यामध्ये फक्त एक हळदीकुंकू ल्हाणीचा पास देण्यात येईल. अतिरिक्त ल्हाणीच्या पासाकरिता प्रत्येकी <strong>५०/- रुपये</strong> आकारले जातील याची नोंद घ्यावी. तसेच वर्गणी हॉलवर घेण्यात येणार नाही. स्वतःचे पास एरिया कार्यकर्त्यांकडून मिळवून घ्यावेत; वर्गणी भरल्याची पावती आणि पास न चुकता संमेलनाला येताना घेऊन यावेत.</li>
                <li><strong>(४)</strong> हळदीकुंकूची ल्हाणी हॉलवरच देण्यात येतील.</li>
                <li><strong>(५)</strong> <strong>मार्च २०२६</strong> ची १० वी (६५% च्या वर) व १२ वी (६०% च्या वर) प्रथम प्रयत्नात पास झालेल्या व ग्रॅज्युएशन प्रथम श्रेणीत (फर्स्ट क्लास) कम्प्लीट झालेल्या विद्यार्थ्यांचा सत्कार करण्यात येईल. मार्कशीटची झेरॉक्स कॉपी स्वतःची सही करून व मोबाईल नंबर लिहून दि. <strong>१५ जानेवारी</strong> पूर्वी कार्यकर्त्याकडे जमा करावी.</li>
                <li><strong>(६)</strong> सांस्कृतिक कार्यक्रमात भाग घेण्यासाठी आपली नावे <strong>श्री रुपेश राऊळ - M. 84603 00774</strong> यांच्याकडे आणि शालेय विद्यार्थ्यांनी आपली नावे <strong>श्री मनिष खानोलकर - M. 9724478030</strong> यांच्याकडे दि. <strong>१५ जानेवारी</strong> पर्यंत नोंदवावीत. त्यानंतर नावे घेण्यात येणार नाहीत. सांस्कृतिक कार्यक्रमाकरिता फक्त २० मुले-मुली भाग घेऊ शकतील. जास्त नावे घेण्यात येणार नाहीत.</li>
                <li><strong>(७)</strong> लक्की ड्रॉ ठेवण्यात आलेला आहे. त्याची कूपन नरोत्तम झवेरी हॉलवर दुपारी <strong>२-०० ते ३-००</strong> पर्यंत देण्यात येतील. कूपन घेण्यासाठी आपली पैसे भरलेली पावती दाखवावी.</li>
              </ol>
            </div>

            <!-- Office Bearers Footer -->
            <div class="pt-3 border-t-2 border-gray-800">
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center text-xs sm:text-sm">
                <div>
                  <div class="font-bold">श्री संतोष गावडे - अध्यक्ष</div>
                  <div class="text-gray-700">(मो. 99740 14229)</div>
                </div>
                <div>
                  <div class="font-bold">श्री रविकांत गावडे - उपाध्यक्ष</div>
                  <div class="text-gray-700">(मो. 99138 10081)</div>
                </div>
                <div>
                  <div class="font-bold">श्री हेमंत राणे - सेक्रेटरी</div>
                  <div class="text-gray-700">(मो. 99250 64071)</div>
                </div>
                <div>
                  <div class="font-bold">श्री सुधीर पेडणेकर - खजानची</div>
                  <div class="text-gray-700">(मो. 99980 02187)</div>
                </div>
                <div>
                  <div class="font-bold">श्री कृणाल परब - सह खजानची</div>
                  <div class="text-gray-700">(मो. 90338 28837)</div>
                </div>
                <div>
                  <div class="font-bold">श्री रुपेश राऊळ - सह सेक्रेटरी</div>
                  <div class="text-gray-700">(मो. 84603 00774)</div>
                </div>
              </div>
              <div class="mt-3 text-center">
                <span class="inline-block px-5 py-1 text-sm sm:text-base font-extrabold border-2 border-gray-900 rounded-full">
                  सिंधुदुर्ग मित्र मंडळ ट्रस्ट
                </span>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    function renderMemberSammelanInfoAndPassView() {
      const sam = getActiveSammelan();
      const td = state.trustDetails || {};
      const isCompleted = sam.status === 'completed';
      const loginMob10 = normMobile10(userSession.mobile);

      const vList = (sam.registrations && sam.registrations.vargani) || [];
      const myVarganiRecords = loginMob10
        ? vList.filter(v => normMobile10(v.mobile) === loginMob10)
        : [];

      let memberVarganiHtml = '';
      if (!myVarganiRecords.length) {
        memberVarganiHtml = `
          <div class="p-4 rounded-xl border border-amber-200 bg-amber-50/70 text-xs text-amber-950 space-y-1">
            <div class="font-bold">या संमेलनासाठी तुमची वर्गणी नोंद अद्याप आढळली नाही.</div>
            <div>लॉगिन मोबाईल: <strong>${esc(loginMob10 || '-')}</strong> • तुम्ही वर्गणी भरली असल्यास आपल्या विभागातील कार्यकर्त्याशी संपर्क साधा.</div>
          </div>
        `;
      } else {
        memberVarganiHtml = myVarganiRecords.map(rec => {
          const parts = getVarganiParts(rec);
          const isPaid = rec.status === 'Paid';
          const disableDocs = isCompleted;

          return `
            <div class="p-4 sm:p-5 rounded-2xl border ${isPaid ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/50'} space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2.5">
                <div>
                  <div class="text-xs text-gray-500">सदस्याचे नाव:</div>
                  <div class="text-base font-bold text-navy">${esc(rec.name)}</div>
                  <div class="text-[11px] text-gray-600">पावती क्र.: <strong class="font-mono">${esc(rec.receiptNo || '-')}</strong> • कुटुंब व्यक्ती: <strong>${rec.familyCount}</strong></div>
                </div>
                <div class="text-right">
                  <div class="text-sm font-bold text-navy">${formatINR(parts.totalAmt)}</div>
                  <span class="inline-block px-2.5 py-0.5 text-[11px] font-bold rounded-full ${isPaid ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-900 border border-amber-300'}">
                    ${isPaid ? '✔ वर्गणी जमा (Paid)' : '⏳ पेमेंट बाकी (Pending)'}
                  </span>
                </div>
              </div>

              ${disableDocs ? `
                <div class="p-3 rounded-xl bg-gray-100 border border-gray-300 text-xs text-gray-700 font-semibold">
                  🔒 हे संमेलन पूर्ण झाले आहे (Completed). त्यामुळे या संमेलनाची पावती आणि हळदीकुंकू पास सुविधा बंद (Disabled) करण्यात आली आहे.
                </div>
                <div class="flex flex-wrap gap-2">
                  <button type="button" disabled class="px-4 py-2 text-xs font-bold text-gray-400 bg-gray-200 border border-gray-300 rounded-full cursor-not-allowed">
                    🧾 वर्गणी पावती (Disabled)
                  </button>
                  <button type="button" disabled class="px-4 py-2 text-xs font-bold text-gray-400 bg-gray-200 border border-gray-300 rounded-full cursor-not-allowed">
                    🎟️ हळदीकुंकू पास (Disabled)
                  </button>
                </div>
              ` : `
                <div class="flex flex-wrap items-center gap-2.5">
                  <button type="button" onclick="openReceiptModal('${rec.id}')"
                    class="px-4 py-2 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light shadow-xs">
                    🧾 वर्गणी पावती पहा / डाउनलोड करा
                  </button>
                  ${isPaid ? `
                    <button type="button" onclick="openHaldiPassModal('${rec.id}')"
                      class="px-4 py-2 text-xs font-bold text-amber-950 bg-amber-100 border border-amber-300 rounded-full hover:bg-amber-200">
                      🎟️ हळदीकुंकू पास पहा (${parts.totalPasses} पास)
                    </button>
                  ` : `
                    <span class="text-[11px] text-amber-800 font-semibold">वर्गणी जमा (Paid) झाल्यावर हळदीकुंकू पास येथे दिसेल.</span>
                  `}
                </div>
              `}
            </div>
          `;
        }).join('');
      }

      return `
        <div class="space-y-4 ufx-animate-page">
          <div class="p-4 sm:p-6 rounded-2xl border border-gold/40 bg-white shadow-xs space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-3">
              <div>
                <span class="text-[11px] font-bold uppercase tracking-wider text-bhagwa-dark">वार्षिक स्नेहसंमेलन माहिती</span>
                <h3 class="text-lg sm:text-xl font-bold text-navy mt-0.5">${esc(sam.title)}</h3>
              </div>
              <span class="px-3 py-1 text-xs font-bold rounded-full ${isCompleted ? 'bg-gray-200 text-gray-700 border border-gray-300' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'}">
                ${isCompleted ? '🔒 संमेलन पूर्ण झाले' : '● संमेलन नियोजित / चालू'}
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div class="p-3 rounded-xl bg-[#FAF7F3] border border-[#EAE4DC]">
                <div class="text-gray-500 font-semibold">📅 संमेलन दिनांक व वेळ:</div>
                <div class="text-sm font-bold text-gray-900 mt-0.5">${esc(sam.eventDate || '-')}</div>
              </div>
              <div class="p-3 rounded-xl bg-[#FAF7F3] border border-[#EAE4DC]">
                <div class="text-gray-500 font-semibold">📍 संमेलन स्थळ (Address):</div>
                <div class="text-sm font-bold text-gray-900 mt-0.5">${esc(sam.venue || '-')}</div>
              </div>
              <div class="p-3 rounded-xl bg-[#FAF7F3] border border-[#EAE4DC]">
                <div class="text-gray-500 font-semibold">🏛️ आयोजक संस्था:</div>
                <div class="text-xs font-bold text-navy mt-0.5">${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</div>
                <div class="text-[11px] text-gray-600">Reg. No.: ${esc(td.regNo || 'GUJ/23664/AHMEDABAD')}</div>
              </div>
              <div class="p-3 rounded-xl bg-[#FAF7F3] border border-[#EAE4DC]">
                <div class="text-gray-500 font-semibold">📞 संपर्क व कार्यालय:</div>
                <div class="text-xs font-semibold text-gray-800 mt-0.5">${esc(td.officeAddress || 'अहमदाबाद, गुजरात • malvanisamaj219@gmail.com')}</div>
              </div>
            </div>
          </div>

          <div class="space-y-2.5">
            <h4 class="text-sm font-bold text-navy">📜 अधिकृत संमेलन निर्देशिका / निमंत्रण पत्रिका:</h4>
            ${buildSammelanNirdeshikaHTML()}
          </div>

          <div class="space-y-2.5">
            <h4 class="text-sm font-bold text-navy">🧾 तुमची वर्गणी पावती व हळदीकुंकू पास:</h4>
            ${memberVarganiHtml}
          </div>
        </div>
      `;
    }

    let memberMarksheetUploadData = '';
    let memberMarksheetUploadName = '';
    let staffMarksheetUploadData = '';
    let staffMarksheetUploadName = '';

    function compressMarksheetImageFile(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('File read failed'));
        reader.onload = function (ev) {
          const img = new Image();
          img.onerror = () => resolve(ev.target.result || '');
          img.onload = function () {
            try {
              const maxDim = 900;
              let w = img.width;
              let h = img.height;
              if (w > maxDim || h > maxDim) {
                if (w >= h) {
                  h = Math.round((h * maxDim) / w);
                  w = maxDim;
                } else {
                  w = Math.round((w * maxDim) / h);
                  h = maxDim;
                }
              }
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, w, h);
              ctx.drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL('image/jpeg', 0.72));
            } catch (e) {
              resolve(ev.target.result || '');
            }
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
      });
    }

    async function handleStudentMarksheetFileChange(source, inputEl) {
      const file = inputEl && inputEl.files && inputEl.files[0];
      const previewId = source === 'member' ? 'ms-marksheet-preview' : 's-marksheet-preview';
      const previewEl = document.getElementById(previewId);
      if (!file) {
        if (source === 'member') { memberMarksheetUploadData = ''; memberMarksheetUploadName = ''; }
        else { staffMarksheetUploadData = ''; staffMarksheetUploadName = ''; }
        if (previewEl) previewEl.innerHTML = '';
        return;
      }
      const minCertBytes = 20 * 1024;
      const maxCertBytes = 100 * 1024;
      const fileSizeKb = (file.size / 1024).toFixed(1);
      if (file.size < minCertBytes || file.size > maxCertBytes) {
        if (source === 'member') { memberMarksheetUploadData = ''; memberMarksheetUploadName = ''; }
        else { staffMarksheetUploadData = ''; staffMarksheetUploadName = ''; }
        if (previewEl) {
          previewEl.innerHTML = `<div class="mt-1.5 p-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">⚠️ प्रमाणपत्र / गुणपत्रिका फाईलची साईझ २० KB ते १०० KB दरम्यान असावी! (सध्याची साईझ: ${fileSizeKb} KB)</div>`;
        }
        showToast(`फाईल साईझ २० KB ते १०० KB दरम्यान असावी! (निवडलेली फाईल: ${fileSizeKb} KB)`, true);
        inputEl.value = '';
        return;
      }
      try {
        const compressed = await compressMarksheetImageFile(file);
        if (source === 'member') {
          memberMarksheetUploadData = compressed;
          memberMarksheetUploadName = file.name;
        } else {
          staffMarksheetUploadData = compressed;
          staffMarksheetUploadName = file.name;
          const msSel = document.getElementById('s-marksheet');
          if (msSel) msSel.value = 'होय';
        }
        if (previewEl) {
          previewEl.innerHTML = `
            <div class="mt-2 flex items-center gap-2.5 p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold">
              <img src="${compressed}" alt="Marksheet Preview" class="w-12 h-12 object-cover rounded border border-emerald-300 shrink-0" />
              <span class="truncate">✔ गुणपत्रिका फोटो तयार आहे (${esc(file.name)})</span>
            </div>`;
        }
        showToast('✔ गुणपत्रिका फोटो अपलोड व कॉम्प्रेस झाला!');
      } catch (err) {
        console.error(err);
        showToast('फोटो वाचताना अडचण आली — कृपया पुन्हा प्रयत्न करा.', true);
      }
    }

    function viewStudentMarksheetModal(studentId) {
      const r = (state.registrations.students || []).find(x => x.id === studentId);
      if (!r || !r.marksheetPhoto) {
        showToast('या विद्यार्थ्याच्या नोंदीत गुणपत्रिका फोटो उपलब्ध नाही.', true);
        return;
      }
      const titleEl = document.getElementById('pro-doc-modal-title');
      const bodyEl = document.getElementById('pro-doc-modal-body');
      const modal = document.getElementById('pro-doc-modal');
      if (!modal || !bodyEl) return;
      if (titleEl) titleEl.textContent = `🎓 गुणपत्रिका फोटो — ${r.name}`;
      bodyEl.innerHTML = `
        <div id="student-marksheet-doc" class="space-y-3 text-xs bg-white p-3 rounded-xl border border-stone-200">
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-lg bg-stone-50 border border-stone-200">
            <div><span class="text-gray-500 block text-[10px]">विद्यार्थी</span><strong class="text-navy">${esc(r.name)}</strong></div>
            <div><span class="text-gray-500 block text-[10px]">पालक</span><strong>${esc(r.parent || '-')}</strong></div>
            <div><span class="text-gray-500 block text-[10px]">परीक्षा / निकाल</span><strong>${esc(r.exam)} • ${esc(r.result || '-')}</strong></div>
            <div><span class="text-gray-500 block text-[10px]">संपर्क</span><strong>${esc(r.mobile || '-')}</strong></div>
          </div>
          <div class="rounded-xl overflow-hidden border border-stone-200 bg-stone-50 text-center p-2">
            <img src="${r.marksheetPhoto}" alt="Marksheet" class="max-h-[60vh] mx-auto rounded-lg object-contain shadow-xs" />
          </div>
        </div>
      `;
      const pngBtn = document.getElementById('pro-doc-png-btn');
      if (pngBtn) {
        pngBtn.onclick = () => {
          const a = document.createElement('a');
          a.href = r.marksheetPhoto;
          a.download = `Marksheet_${String(r.name || 'Student').replace(/\s+/g, '_')}.jpg`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
        };
      }
      const printBtn = document.getElementById('pro-doc-print-btn');
      if (printBtn) {
        printBtn.onclick = () => {
          const pr = document.getElementById('print-report-container');
          if (pr) pr.innerHTML = bodyEl.innerHTML;
          window.print();
        };
      }
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function renderMemberCulturalView() {
      const myMob = normMobile10(userSession.mobile);
      const allCultural = Array.isArray(state.registrations.cultural) ? state.registrations.cultural : [];
      const myEntries = allCultural.filter(r =>
        (myMob && (normMobile10(r.contact) === myMob || normMobile10(r.submittedByMobile) === myMob))
      );

      return `
        <div class="space-y-4">
          <div class="p-4 sm:p-5 rounded-2xl border border-gold/35 bg-white shadow-xs space-y-4">
            <div class="pb-2.5 border-b border-stone-200">
              <h3 class="text-sm sm:text-base font-bold text-navy">🎭 सांस्कृतिक कार्यक्रम सहभाग नोंदणी (Cultural Participation)</h3>
              <p class="text-xs text-gray-500 mt-0.5">नृत्य, गाणे, नाटिका किंवा इतर सादरीकरणासाठी सहभागी सदस्यांची माहिती येथे नोंदवा.</p>
            </div>
            ${(() => {
              const heads = getCommitteeContactsByType('cultural');
              const maxCulturalLimit = getCulturalMaxLimit();
              const isFull = allCultural.length >= maxCulturalLimit;
              const contactInfo = getCommitteeHeadDisplayText('cultural', 'श्री रुपेश राऊळ (मो. 84603 00774)');
              let html = '';
              if (heads.length) {
                html += `<div class="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                  📲 <strong>सांस्कृतिक समिती जबाबदार कार्यकर्ता:</strong> ${heads.map(h => `<strong>${esc(h.memberName)}</strong> (📱 ${esc(h.mobile)})`).join(' • ')} — फॉर्म सबमिट केल्यावर थेट त्यांच्या WhatsApp वर मेसेज जाईल.
                </div>`;
              }
              if (isFull) {
                html += `<div class="p-3 rounded-xl bg-red-50 border border-red-300 text-xs text-red-800 font-semibold leading-relaxed">
                  ⚠️ <strong>नोंदणी मर्यादा पूर्ण (${allCultural.length}/${maxCulturalLimit}):</strong> सांस्कृतिक कार्यक्रमासाठी ${maxCulturalLimit} नावे पूर्ण झाली आहेत. नवीन नाव नोंदवण्यासाठी कृपया दिलेल्या कार्यकर्त्याशी संपर्क साधा: <strong>${esc(contactInfo)}</strong>
                </div>`;
              } else {
                html += `<div class="text-[11px] font-semibold text-navy bg-navy-subtle/60 border border-navy/20 px-3 py-1.5 rounded-lg inline-block">
                  सध्याच्या सांस्कृतिक नोंदी: <strong>${allCultural.length} / ${maxCulturalLimit}</strong> (बाकी जागा: ${Math.max(0, maxCulturalLimit - allCultural.length)})
                </div>`;
              }
              return html;
            })()}

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div class="sm:col-span-2 lg:col-span-2">
                <label class="block font-semibold text-gray-700 mb-1">कलाकार / ग्रुपचे नाव *</label>
                <input id="mcu-name" type="text" placeholder="उदा. स्वरा सावंत किंवा कोकण ग्रुप" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">सादरीकरण प्रकार *</label>
                <select id="mcu-type" onchange="toggleCulturalDanceFields(this.value, 'mcu-dance-fields')" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  <option value="नृत्य">नृत्य (Dance)</option>
                  <option value="गाणे">गाणे (Song)</option>
                  <option value="नाटिका">नाटिका (Skit)</option>
                  <option value="इतर">इतर (Other)</option>
                </select>
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">अंदाजित वेळ (मिनिटे)</label>
                <input id="mcu-dur" type="number" min="1" max="30" value="5" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">संपर्क मोबाईल नंबर *</label>
                <input id="mcu-contact" type="tel" value="${esc(myMob)}" placeholder="१० अंकी मोबाईल नंबर" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div id="mcu-dance-fields">
                <label class="block font-semibold text-gray-700 mb-1">गाण्याचे नाव (नृत्यासाठी)</label>
                <input id="mcu-song-name" type="text" placeholder="उदा. कोळीगीत / लावणी..." class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div class="sm:col-span-2 lg:col-span-3">
                <label class="block font-semibold text-gray-700 mb-1">सहभागी कलाकारांची नावे / अतिरिक्त तपशील (पर्यायी)</label>
                <input id="mcu-participants" type="text" placeholder="उदा. आरोही, सान्वी, तन्वी (एकूण ३ सहभागी)" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
            </div>

            <div class="flex justify-end pt-1">
              <button type="button" onclick="submitMemberCulturalEntry()" class="w-full sm:w-auto px-6 py-2.5 text-sm font-bold text-white bg-navy rounded-lg hover:bg-navy-light shadow-xs">
                🎭 सांस्कृतिक नोंदणी सबमिट करा
              </button>
            </div>
          </div>

          <div class="p-4 sm:p-5 rounded-2xl border border-stone-200 bg-white space-y-3">
            <h4 class="text-sm font-bold text-navy">तुमच्या नोंदवलेल्या सांस्कृतिक सादरीकरणांची यादी (${myEntries.length})</h4>
            ${myEntries.length === 0
              ? `<p class="text-xs text-gray-500">तुम्ही अद्याप कोणतीही सांस्कृतिक नोंदणी केलेली नाही.</p>`
              : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  ${myEntries.map((r, idx) => `
                    <div class="p-3 rounded-xl bg-stone-50 border border-stone-200 text-xs space-y-1">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-bold text-navy">${idx + 1}. ${esc(r.name)}</span>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-navy-subtle text-navy">${esc(r.type)} • ${r.duration} मि.</span>
                      </div>
                      ${r.songName ? `<div class="text-gray-700">🎵 गाणे: <strong>${esc(r.songName)}</strong></div>` : ''}
                      ${r.participants ? `<div class="text-gray-600">👥 सहभागी: ${esc(r.participants)}</div>` : ''}
                      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span class="text-[11px] text-gray-500">📱 संपर्क: ${esc(r.contact || '-')} • ट्रॅक स्थिती: <strong>${esc(r.ready || 'नाही')}</strong></span>
                        ${getCommitteeContactsByType('cultural').length > 0
                          ? `<button type="button" onclick="sendCulturalEntryToCommitteeWhatsApp('${r.id}')" class="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700">📲 कार्यकर्त्याला WhatsApp</button>`
                          : ''
                        }
                      </div>
                    </div>
                  `).join('')}
                </div>`
            }
          </div>
        </div>
      `;
    }

    const DEFAULT_CULTURAL_MAX_ENTRIES = 15;

    function getCulturalMaxLimit() {
      const val = Number(state.culturalMaxEntries);
      return Number.isFinite(val) && val >= 1 ? Math.floor(val) : DEFAULT_CULTURAL_MAX_ENTRIES;
    }

    function saveCulturalMaxLimit() {
      if (!canManageCommitteeSection('cultural')) {
        showToast('फक्त सांस्कृतिक समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) ही मर्यादा बदलू शकतात.', true);
        return;
      }
      const inp = document.getElementById('cu-max-limit-input');
      const val = parseInt(inp ? inp.value : '', 10);
      if (!Number.isFinite(val) || val < 1 || val > 200) {
        showToast('कृपया १ ते २०० दरम्यान वैध संख्या टाका.', true);
        if (inp) inp.focus();
        return;
      }
      state.culturalMaxEntries = val;
      state.culturalMaxEntriesUpdatedAt = Date.now();
      saveState();
      renderAll();
      showToast(`✔ सांस्कृतिक कार्यक्रम मर्यादा ${val} नावांवर सेट केली गेली`);
    }

    function getCommitteeContactsByType(typeKey) {
      if (!Array.isArray(state.committeeContacts)) state.committeeContacts = [];
      return state.committeeContacts.filter(c => c && c.committeeType === typeKey && normMobile10(c.mobile).length === 10);
    }

    function getCommitteeHeadDisplayText(typeKey, fallbackText = '') {
      const heads = getCommitteeContactsByType(typeKey);
      if (heads.length) {
        return heads.map(h => `${h.memberName} (मो. ${h.mobile})`).join(', ');
      }
      return fallbackText || 'अध्यक्षांनी अद्याप जबाबदार कार्यकर्ता नियुक्त केलेला नाही';
    }

    function canManageCommitteeSection(typeKey) {
      if (isAdminRole()) return true;
      if (isMemberRole()) return false;
      const heads = getCommitteeContactsByType(typeKey);
      if (!heads.length) return false;
      const sessMob = normMobile10(userSession.mobile);
      const sessName = String(userSession.name || '').trim().toLowerCase();
      return heads.some(h => {
        const hMob = normMobile10(h.mobile);
        const hName = String(h.memberName || '').trim().toLowerCase();
        return (sessMob && hMob && sessMob === hMob) || (sessName && hName && sessName === hName);
      });
    }

    function buildCulturalWhatsAppMessage(entry) {
      const sam = typeof getActiveSammelan === 'function' ? getActiveSammelan() : { title: 'वार्षिक स्नेहसंमेलन' };
      const lines = [
        `🎭 *सांस्कृतिक कार्यक्रम सहभाग नोंदणी*`,
        `🏛️ Sindhudurg Mitra Mandal Trust (${sam.title || 'वार्षिक संमेलन'})`,
        `━━━━━━━━━━━━━━━━`,
        `👤 कलाकार / ग्रुप: *${entry.name || '-'}*`,
        `🎶 प्रकार: *${entry.type || '-'}* (${entry.duration || 5} मिनिटे)`,
        entry.songName ? `🎵 गाण्याचे नाव: ${entry.songName}` : '',
        entry.participants ? `👥 सहभागी नावे: ${entry.participants}` : '',
        `📱 संपर्क मोबाईल: ${entry.contact || '-'}`,
        `━━━━━━━━━━━━━━━━`,
        `कृपया ही नोंद सांस्कृतिक यादीत समाविष्ट करून घ्यावी.`
      ].filter(Boolean);
      return lines.join('\n');
    }

    function sendCulturalEntryToCommitteeWhatsApp(entryId) {
      const entry = (state.registrations.cultural || []).find(x => x.id === entryId);
      if (!entry) return;
      const culturalHeads = getCommitteeContactsByType('cultural');
      if (!culturalHeads.length) {
        showToast('अध्यक्षांनी (Admin) अद्याप सांस्कृतिक समिती कार्यकर्त्याचा नंबर नोंदवलेला नाही.', true);
        return;
      }
      const target = culturalHeads[0];
      const targetMob = normMobile10(target.mobile);
      const msg = buildCulturalWhatsAppMessage(entry);
      const waUrl = `https://wa.me/91${targetMob}?text=${encodeURIComponent(msg)}`;
      window.open(waUrl, '_blank');
    }

    function submitMemberCulturalEntry() {
      const existingCultural = Array.isArray(state.registrations.cultural) ? state.registrations.cultural : [];
      const maxCulturalLimit = getCulturalMaxLimit();
      if (existingCultural.length >= maxCulturalLimit) {
        const contactInfo = getCommitteeHeadDisplayText('cultural', 'श्री रुपेश राऊळ (मो. 84603 00774)');
        showToast(`⚠️ सांस्कृतिक कार्यक्रमासाठी ${maxCulturalLimit} नावांची मर्यादा पूर्ण झाली आहे! नवीन नाव नोंदवण्यासाठी कृपया दिलेल्या कार्यकर्त्याशी संपर्क साधा: ${contactInfo}`, true);
        return;
      }
      const name = requireInput('mcu-name', 'कलाकार / ग्रुपचे नाव');
      if (!name) return;
      const type = document.getElementById('mcu-type')?.value || 'नृत्य';
      const duration = Math.max(1, Number(document.getElementById('mcu-dur')?.value) || 5);
      const contact = (document.getElementById('mcu-contact')?.value || '').trim() || normMobile10(userSession.mobile);
      const songName = type === 'नृत्य' ? (document.getElementById('mcu-song-name')?.value || '').trim() : '';
      const participants = (document.getElementById('mcu-participants')?.value || '').trim();
      const nowTs = Date.now();
      const newId = uid('CU');

      const newEntry = {
        id: newId,
        name,
        type,
        songName,
        participants,
        hasSongFile: false,
        songFileName: '',
        duration,
        contact,
        ready: 'नाही',
        submittedByRole: 'member',
        submittedByMobile: normMobile10(userSession.mobile),
        createdAt: nowTs,
        updatedAt: nowTs
      };

      if (!Array.isArray(state.registrations.cultural)) state.registrations.cultural = [];
      state.registrations.cultural.push(newEntry);
      saveState();
      renderAll();

      const culturalHeads = getCommitteeContactsByType('cultural');
      if (culturalHeads.length > 0) {
        const target = culturalHeads[0];
        const targetMob = normMobile10(target.mobile);
        const waUrl = `https://wa.me/91${targetMob}?text=${encodeURIComponent(buildCulturalWhatsAppMessage(newEntry))}`;
        showToast(`✔ नोंदणी झाली! ${target.memberName} (${targetMob}) यांना WhatsApp मेसेज उघडत आहे...`);
        window.open(waUrl, '_blank');
      } else {
        showToast('✔ तुमची सांस्कृतिक कार्यक्रमाची नोंदणी यशस्वी झाली!');
      }
    }

    function toAsciiDigits(str) {
      const dev = '०१२३४५६७८९';
      return String(str || '').replace(/[०-९]/g, ch => String(dev.indexOf(ch)));
    }

    function validateStudentEligibility(exam, resultRaw) {
      const raw = String(resultRaw || '').trim();
      if (!raw) {
        return { ok: false, msg: 'कृपया टक्केवारी / निकाल प्रविष्ट करा.' };
      }
      const ascii = toAsciiDigits(raw);
      const lower = ascii.toLowerCase();

      if (exam === '१०वी' || exam === '१२वी') {
        const match = ascii.match(/(\d+(?:\.\d+)?)/);
        if (!match) {
          return { ok: false, msg: `नियम: ${exam} साठी किमान ७०% (Minimum 70%) टक्केवारी अंकात प्रविष्ट करा (उदा. 78.5%).` };
        }
        const pct = parseFloat(match[1]);
        if (isNaN(pct) || pct < 70 || pct > 100) {
          return { ok: false, msg: `अपात्र नोंद: ${exam} उत्तीर्ण विद्यार्थ्यांसाठी किमान ७०% (Minimum 70%) आवश्यक आहेत.` };
        }
        const formatted = /%/.test(raw) ? raw : `${raw}%`;
        return { ok: true, formatted };
      }

      if (exam === 'डिग्री') {
        if (/\b(second|2nd|third|3rd|pass\s*class|fail|atkt)\b|द्वितीय|तृतीय|पास\s*क्लास/.test(lower)) {
          return { ok: false, msg: 'अपात्र नोंद: पदवी (Graduation) साठी First Class आवश्यक आहे.' };
        }
        const hasFirstClassKeyword = /\b(first\s*class|1st\s*class|distinction|first\s*div|1st\s*div|honours|honors|merit)\b|प्रथम\s*श्रेणी|फर्स्ट\s*क्लास|डिस्टिंक्शन/.test(lower);
        const numMatch = ascii.match(/(\d+(?:\.\d+)?)/);
        if (hasFirstClassKeyword) {
          return { ok: true, formatted: raw };
        }
        if (numMatch) {
          const val = parseFloat(numMatch[1]);
          if (val >= 60 && val <= 100) {
            return { ok: true, formatted: /%/.test(raw) ? `${raw} (First Class)` : `${raw}% (First Class)` };
          }
          return { ok: false, msg: 'अपात्र नोंद: पदवी (Graduation) साठी First Class (किमान ६०% किंवा First Class / Distinction) आवश्यक आहे.' };
        }
        return { ok: false, msg: 'नियम: पदवी (Graduation) साठी "First Class" किंवा "Distinction" किंवा किमान ६०% प्रविष्ट करा.' };
      }

      return { ok: true, formatted: raw };
    }

    function updateStudentResultHint(prefix) {
      const examEl = document.getElementById(prefix + '-exam');
      const resEl = document.getElementById(prefix + '-result');
      const hintEl = document.getElementById(prefix + '-rule-hint');
      if (!examEl || !resEl) return;
      const ex = examEl.value;
      if (ex === '१०वी' || ex === '१२वी') {
        resEl.placeholder = 'किमान 70% आवश्यक (उदा. 78.5%)';
        if (hintEl) hintEl.textContent = `📌 ${ex} साठी किमान ७०% (Minimum 70%) आवश्यक आहेत.`;
      } else if (ex === 'डिग्री') {
        resEl.placeholder = 'First Class / Distinction (किंवा 60%+)';
        if (hintEl) hintEl.textContent = '📌 पदवी (Graduation) साठी First Class आवश्यक आहे.';
      } else {
        resEl.placeholder = 'विशेष यश / निकाल तपशील';
        if (hintEl) hintEl.textContent = '📌 विशेष शैक्षणिक यशाचा तपशील प्रविष्ट करा.';
      }
    }

    function renderMemberStudentView() {
      const myMob = normMobile10(userSession.mobile);
      const allStudents = Array.isArray(state.registrations.students) ? state.registrations.students : [];
      const myEntries = allStudents.filter(r =>
        (myMob && (normMobile10(r.mobile) === myMob || normMobile10(r.submittedByMobile) === myMob))
      );

      return `
        <div class="space-y-4">
          <div class="p-4 sm:p-5 rounded-2xl border border-gold/35 bg-white shadow-xs space-y-4">
            <div class="pb-2.5 border-b border-stone-200">
              <h3 class="text-sm sm:text-base font-bold text-navy">🎓 विद्यार्थी गुणगौरव व गुणपत्रिका नोंदणी (Student Marksheet Upload)</h3>
              <p class="text-xs text-gray-500 mt-0.5">विद्यार्थ्याची माहिती भरा आणि गुणपत्रिकेचा (Marksheet) स्पष्ट फोटो अपलोड करा.</p>
            </div>

            <div class="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-1">
              <div class="font-bold text-amber-900">📌 विद्यार्थी गुणगौरव पात्रता नियम (Eligibility Rules):</div>
              <div class="flex flex-wrap gap-x-4 gap-y-1">
                <span>• <strong>१०वी व १२वी उत्तीर्ण:</strong> किमान <strong>७०% (Minimum 70%)</strong> आवश्यक</span>
                <span>• <strong>पदवी (Graduation / Degree):</strong> <strong>First Class</strong> आवश्यक</span>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <label class="block font-semibold text-gray-700 mb-1">विद्यार्थ्याचे पूर्ण नाव *</label>
                <input id="ms-name" type="text" placeholder="विद्यार्थ्याचे पूर्ण नाव" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">पालकांचे नाव *</label>
                <input id="ms-parent" type="text" value="${esc(userSession.name || '')}" placeholder="वडिलांचे / आईचे नाव" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">परीक्षा / इयत्ता *</label>
                <select id="ms-exam" onchange="updateStudentResultHint('ms')" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                  <option value="१०वी">१०वी (10th — किमान 70%)</option>
                  <option value="१२वी">१२वी (12th — किमान 70%)</option>
                  <option value="डिग्री">पदवी / Graduation (First Class)</option>
                  <option value="इतर">इतर विशेष यश (Other)</option>
                </select>
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">टक्केवारी / निकाल (Result) *</label>
                <input id="ms-result" type="text" placeholder="किमान 70% आवश्यक (उदा. 78.5%)" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                <p id="ms-rule-hint" class="text-[11px] text-amber-800 font-medium mt-1">📌 १०वी साठी किमान ७०% (Minimum 70%) आवश्यक आहेत.</p>
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">संपर्क मोबाईल नंबर *</label>
                <input id="ms-mobile" type="tel" value="${esc(myMob)}" placeholder="१० अंकी मोबाईल नंबर" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">📷 गुणपत्रिका / प्रमाणपत्र फोटो अपलोड (20 KB ते 100 KB) *</label>
                <input id="ms-marksheet-file" type="file" accept="image/*" onchange="handleStudentMarksheetFileChange('member', this)"
                  class="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-lg" />
              </div>
            </div>

            <div id="ms-marksheet-preview">
              ${memberMarksheetUploadData
                ? `<div class="mt-1 flex items-center gap-2.5 p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold">
                     <img src="${memberMarksheetUploadData}" alt="Marksheet Preview" class="w-12 h-12 object-cover rounded border border-emerald-300 shrink-0" />
                     <span class="truncate">✔ गुणपत्रिका फोटो तयार आहे (${esc(memberMarksheetUploadName)})</span>
                   </div>`
                : `<div class="text-[11px] text-amber-800 font-medium">* कृपया गुणपत्रिकेचा स्पष्ट फोटो अपलोड करा (आपोआप लहान साईजमध्ये सेव्ह होईल).</div>`
              }
            </div>

            <div class="flex justify-end pt-1">
              <button type="button" onclick="submitMemberStudentEntry()" class="w-full sm:w-auto px-6 py-2.5 text-sm font-bold text-white bg-navy rounded-lg hover:bg-navy-light shadow-xs">
                🎓 विद्यार्थी व गुणपत्रिका सबमिट करा
              </button>
            </div>
          </div>

          <div class="p-4 sm:p-5 rounded-2xl border border-stone-200 bg-white space-y-3">
            <h4 class="text-sm font-bold text-navy">तुमच्या नोंदवलेल्या विद्यार्थ्यांची यादी (${myEntries.length})</h4>
            ${myEntries.length === 0
              ? `<p class="text-xs text-gray-500">तुम्ही अद्याप कोणत्याही विद्यार्थ्याची नोंदणी केलेली नाही.</p>`
              : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  ${myEntries.map((r, idx) => `
                    <div class="p-3 rounded-xl bg-stone-50 border border-stone-200 text-xs flex items-center justify-between gap-2">
                      <div class="space-y-0.5 min-w-0">
                        <div class="font-bold text-navy">${idx + 1}. ${esc(r.name)}</div>
                        <div class="text-gray-700">${esc(r.exam)} • निकाल: <strong>${esc(r.result || '-')}</strong></div>
                        <div class="text-[11px] text-gray-500">पालक: ${esc(r.parent || '-')} • भेटवस्तू: ${esc(r.gift || 'नाही')}</div>
                      </div>
                      ${r.marksheetPhoto
                        ? `<button type="button" onclick="viewStudentMarksheetModal('${r.id}')" class="px-2.5 py-1.5 text-[11px] font-bold text-white bg-navy rounded-lg shrink-0">🖼️ गुणपत्रिका पहा</button>`
                        : `<span class="text-[11px] text-amber-700 font-semibold shrink-0">फोटो नाही</span>`
                      }
                    </div>
                  `).join('')}
                </div>`
            }
          </div>
        </div>
      `;
    }

    function submitMemberStudentEntry() {
      const name = requireInput('ms-name', 'विद्यार्थ्याचे नाव');
      if (!name) return;
      const parent = requireInput('ms-parent', 'पालकांचे नाव');
      if (!parent) return;
      const result = requireInput('ms-result', 'टक्केवारी / निकाल');
      if (!result) return;
      if (!memberMarksheetUploadData) {
        showToast('कृपया गुणपत्रिकेचा फोटो (Marksheet Photo) अपलोड करा!', true);
        document.getElementById('ms-marksheet-file')?.focus();
        return;
      }

      const exam = document.getElementById('ms-exam')?.value || '१०वी';
      const elig = validateStudentEligibility(exam, result);
      if (!elig.ok) {
        showToast(elig.msg, true);
        document.getElementById('ms-result')?.focus();
        return;
      }
      const mobile = (document.getElementById('ms-mobile')?.value || '').trim() || normMobile10(userSession.mobile);
      const nowTs = Date.now();

      if (!Array.isArray(state.registrations.students)) state.registrations.students = [];
      state.registrations.students.push({
        id: uid('S'),
        name,
        parent,
        exam,
        result: elig.formatted,
        mobile,
        marksheet: 'होय',
        marksheetPhoto: memberMarksheetUploadData,
        marksheetPhotoName: memberMarksheetUploadName,
        gift: 'नाही',
        submittedByRole: 'member',
        submittedByMobile: normMobile10(userSession.mobile),
        createdAt: nowTs,
        updatedAt: nowTs
      });
      memberMarksheetUploadData = '';
      memberMarksheetUploadName = '';
      saveState();
      renderAll();
      showToast('✔ विद्यार्थ्याची माहिती व गुणपत्रिका फोटो यशस्वीरित्या सेव्ह झाली!');
    }

    function renderNewMemberFeeGate(acc) {
      const isPending = acc.feeStatus === 'pending_confirmation';
      const kList = (Array.isArray(state.karyakartas) ? state.karyakartas : []).filter(k => k && k.name);
      const memArea = String(acc.area || '').trim().toLowerCase();
      const sortedK = [...kList].sort((a, b) => {
        const aMatch = memArea && String(a.area || '').trim().toLowerCase() === memArea ? 0 : 1;
        const bMatch = memArea && String(b.area || '').trim().toLowerCase() === memArea ? 0 : 1;
        return aMatch - bMatch || String(a.name || '').localeCompare(String(b.name || ''));
      });
      const receiverOptions = sortedK.map(k => {
        const val = `${k.name}||${normMobile10(k.mobile)}`;
        const label = `${k.name}${k.area ? ' (' + k.area + ')' : ''}${k.mobile ? ' — ' + normMobile10(k.mobile) : ''}`;
        return `<option value="${esc(val)}">${esc(label)}</option>`;
      }).join('');

      return `
        <div class="max-w-2xl mx-auto space-y-4">
          <div class="heritage-hero-bg rounded-2xl p-4 sm:p-5 text-white shadow-md border border-gold/40">
            <h2 class="text-lg sm:text-xl font-bold">Sindhudurg Mitra Mandal Trust — नवीन सदस्य फी</h2>
            <p class="text-xs text-white/90 mt-1">नमस्कार <strong>${esc(acc.name || 'सदस्य')}</strong> (${esc(acc.area || '-')}) • मोबाईल: <strong>${esc(acc.mobile || '-')}</strong></p>
          </div>
          ${isPending ? `
            <div class="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 sm:p-6 space-y-3 text-sm">
              <div class="text-base font-bold text-amber-900">⏳ सदस्यत्व फी पेमेंट Confirm होण्याची प्रतीक्षा आहे</div>
              <p class="text-xs text-amber-900/90 leading-relaxed">
                तुमचे <strong>₹${Number(acc.feeAmount || 0)}</strong> (${esc(acc.feeMode || 'Cash')}) पेमेंट
                <strong>${esc(acc.feeReceiverName || 'कार्यकर्ता')}</strong> यांच्याकडे पडताळणीसाठी पाठवले आहे.
                त्यांनी <strong>Payment Received</strong> मंजूर केल्यावर तुमचे नाव Approved Member लिस्टमध्ये सेव्ह होईल आणि तुमचा <strong>Membership ID व Password</strong> WhatsApp वर पाठवला जाईल. त्यानंतर तुम्ही सर्व पर्याय वापरू शकाल व स्वतःची माहिती एडिट करू शकाल.
              </p>
              ${acc.feeRef ? `<div class="text-xs text-gray-700">Ref / UTR: <strong>${esc(acc.feeRef)}</strong></div>` : ''}
              <div class="flex flex-wrap gap-2 pt-2">
                <button type="button" onclick="resetMemberFeeSubmissionForEdit()" class="px-3.5 py-2 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-lg hover:bg-navy-subtle">
                  ✏️ तपशील बदला / पुन्हा सबमिट करा
                </button>
                <button type="button" onclick="window.location.reload()" class="px-3.5 py-2 text-xs font-semibold text-white bg-navy rounded-lg hover:bg-navy-light">
                  🔄 स्टेटस तपासा (Refresh)
                </button>
              </div>
            </div>
          ` : `
            <div class="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 class="text-base font-bold text-navy">💳 नवीन सदस्यत्व फी भरा (Membership Fee Required)</h3>
                  <p class="text-xs text-gray-600 mt-1">तुम्ही <strong>नवीन सदस्य (New Member)</strong> म्हणून मंजूर झाला आहात. Family Details add/edit करण्यासाठी कृपया सदस्यत्व फी भरून Receiver कार्यकर्त्याकडे Confirm करा.</p>
                </div>
                ${isKhajindarOrAdmin() ? `<button type="button" onclick="openTrustProfileModal()" class="px-3 py-1.5 text-xs font-semibold text-navy bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 shrink-0">⚙️ फी बदला</button>` : ''}
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">फी रक्कम (Amount ₹ — Admin/Khajanchi Fixed) *</label>
                  <input id="mem-fee-amount" type="number" readonly value="${getNewMemberFeeAmount()}"
                    class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg bg-stone-100 text-gray-700 font-bold cursor-not-allowed" />
                  <p class="text-[11px] text-gray-500 mt-1">ही फी फक्त अध्यक्ष (Admin) किंवा खजिनदार (Khajanchi) ठरवतात.</p>
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">पेमेंट पद्धत (Mode) *</label>
                  <select id="mem-fee-mode" class="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-navy">
                    <option value="Cash">Cash (रोख)</option>
                    <option value="UPI">UPI (GPay / PhonePe / Paytm)</option>
                    <option value="Bank">Bank Transfer</option>
                  </select>
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-gray-700 mb-1">Receiver कार्यकर्ता (ज्यांच्याकडे फी दिली) *</label>
                  <select id="mem-fee-receiver" class="w-full px-3 py-2 text-sm bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-navy">
                    <option value="">-- Receiver कार्यकर्ता निवडा --</option>
                    ${receiverOptions}
                  </select>
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-gray-700 mb-1">Transaction / UTR / पावती नंबर (Optional)</label>
                  <input id="mem-fee-ref" type="text" value="${esc(acc.feeRef || '')}" placeholder="UPI असल्यास UTR नंबर टाका"
                    class="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:border-navy" />
                </div>
              </div>
              <button type="button" onclick="submitMemberFeePayment()"
                class="w-full py-2.5 text-sm font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 transition shadow-sm">
                📤 फी पेमेंट Confirm साठी पाठवा
              </button>
            </div>
          `}
        </div>
      `;
    }

    function renderMemberTermsCardView() {
      const td = state.trustDetails || {};
      return `
        <div class="p-4 sm:p-6 rounded-2xl border border-amber-300 bg-[#FFFBF5] shadow-xs space-y-4 text-xs text-gray-800 leading-relaxed ufx-animate-page">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-3">
            <div>
              <h3 class="text-base sm:text-lg font-bold text-navy">📜 Terms &amp; Conditions — ${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</h3>
              <p class="text-[11px] text-gray-600 mt-0.5">Reg. No.: ${esc(td.regNo || 'GUJ/23664/AHMEDABAD')} • Society Reg. No.: ${esc(td.societyRegNo || 'F/23245/Ahmedabad')}</p>
            </div>
            <span class="px-3 py-1 rounded-full bg-amber-100 text-amber-950 font-bold text-[11px]">अधिकृत नियम</span>
          </div>

          <div class="space-y-2">
            <div class="font-bold text-navy">१. सदस्यत्व व माहितीची अचूकता</div>
            <ul class="list-disc pl-5 space-y-1">
              <li>सदस्यांनी दिलेली वैयक्तिक, पत्ता, मोबाईल व कुटुंबाची माहिती खरी, अचूक व अद्ययावत ठेवणे बंधनकारक राहील.</li>
              <li>Membership ID, Password/PIN व खात्याची गोपनीयता राखण्याची संपूर्ण जबाबदारी सदस्याची राहील.</li>
            </ul>
          </div>

          <div class="space-y-2">
            <div class="font-bold text-navy">२. वर्गणी, देणगी, पावत्या व हळदीकुंकू पास</div>
            <ul class="list-disc pl-5 space-y-1">
              <li>वर्गणी, देणगी व नोंदणी शुल्क केवळ मंडळाच्या अधिकृत माध्यमातून (UPI, बँक किंवा अधिकृत कार्यकर्ता पावती) जमा करावे.</li>
              <li>डिजिटल पावत्या, हळदीकुंकू पास व प्रवेश नियम मंडळाच्या पडताळणी व ऑडिटच्या अधीन राहतील.</li>
              <li>व्यवस्थापन समितीने जाहीर केलेल्या अपवादाशिवाय जमा वर्गणी/देणगी सामान्यतः परतावायोग्य (Non-refundable) राहणार नाही.</li>
            </ul>
          </div>

          <div class="space-y-2">
            <div class="font-bold text-navy">३. डेटा सुरक्षा, Archive व शिस्त</div>
            <ul class="list-disc pl-5 space-y-1">
              <li>सदस्य व कुटुंबाची माहिती केवळ ट्रस्ट प्रशासन, संमेलन व कल्याणकारी उपक्रमांसाठी वापरली जाईल.</li>
              <li>चुकून हटवलेल्या नोंदींचे Archive/Audit रेकॉर्ड ठेवले जाते व नियमभंग झाल्यास योग्य ती कारवाई करण्याचा अधिकार ट्रस्टकडे राहील.</li>
              <li>सर्व बाबींसाठी भारतीय कायदे व <strong>अहमदाबाद (गुजरात)</strong> न्यायालयीन कार्यक्षेत्र लागू राहील.</li>
            </ul>
          </div>
        </div>
      `;
    }


    // ==================== MEMBER VARGANI / DENGI PAYMENT & KARYAKARTA CONFIRMATION ====================
    let memberPaySubTab = 'vargani'; // 'vargani' | 'donation'
    let lastMemberGeneratedDoc = null; // { kind: 'vargani'|'donation', id: string }

    function setMemberPaySubTab(tab) {
      memberPaySubTab = tab === 'donation' ? 'donation' : 'vargani';
      renderAll();
    }

    function updateMemberVarganiCalcPreview() {
      const famEl = document.getElementById('mv-family-count');
      const extraEl = document.getElementById('mv-extra-passes');
      const prevEl = document.getElementById('mv-calc-preview');
      if (!famEl || !extraEl || !prevEl) return;
      const fam = Math.max(1, parseInt(famEl.value, 10) || 1);
      const extra = Math.max(0, parseInt(extraEl.value, 10) || 0);
      const baseAmt = 500;
      const extraAmt = extra * EXTRA_HALDI_PASS_RATE;
      const totalAmt = baseAmt + extraAmt;
      prevEl.innerHTML = `वर्गणी: <strong>₹500</strong> + अतिरिक्त हळदीकुंकू पास (${extra} × ₹50): <strong>₹${extraAmt}</strong> = एकूण: <strong class="text-emerald-800">${formatINR(totalAmt)}</strong> (${1 + extra} पास, कुटुंब: ${fam})`;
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

        state.pendingPaymentRequests.push({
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
        });
        saveState();
        renderAll();
        showToast(`✔ ${formatINR(totalAmount)} वर्गणी विनंती '${recName}' यांच्याकडे Confirmation साठी पाठवली!`);
      } else {
        const name = (document.getElementById('md-name')?.value || userSession.name || '').trim();
        const mobile = normMobile10(document.getElementById('md-mobile')?.value || loginMob);
        const amount = Number(document.getElementById('md-amount')?.value) || 0;
        const purpose = (document.getElementById('md-purpose')?.value || 'सामान्य देणगी').trim();
        const pan = (document.getElementById('md-pan')?.value || '').trim().toUpperCase();
        if (!name) { showToast('कृपया देणगीदाराचे पूर्ण नाव टाका.', true); return; }
        if (amount <= 0) { showToast('कृपया योग्य देणगी रक्कम (₹) टाका.', true); return; }

        state.pendingPaymentRequests.push({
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
        });
        saveState();
        renderAll();
        showToast(`✔ ${formatINR(amount)} देणगी विनंती '${recName}' यांच्याकडे Confirmation साठी पाठवली!`);
      }
    }

    async function confirmMemberPaymentRequest(reqId) {
      if (!canVerifyMembers()) {
        showToast('फक्त कार्यकर्ता / खजिनदार / अध्यक्ष पेमेंट Confirm करू शकतात.', true);
        return;
      }
      await fetchLatestFromDriveBeforeCreate();
      if (!Array.isArray(state.pendingPaymentRequests)) state.pendingPaymentRequests = [];
      const idx = state.pendingPaymentRequests.findIndex(r => r.id === reqId);
      if (idx === -1) return;
      const req = state.pendingPaymentRequests[idx];
      if (!isPaymentRequestForMe(req)) {
        showToast('हे पेमेंट दुसऱ्या कार्यकर्त्याकडे (Receiver) Confirm साठी आहे.', true);
        return;
      }

      const nowTs = Date.now();
      const confirmedBy = userSession.name || userSession.role || 'कार्यकर्ता';

      if (req.kind === 'donation') {
        const receiptNo = getNextDonationReceiptNo();
        if (!Array.isArray(state.registrations.donations)) state.registrations.donations = [];
        const newDon = {
          id: uid('D'),
          receiptNo,
          name: req.name,
          mobile: req.mobile || '',
          amount: Number(req.amount) || 0,
          purpose: req.purpose || 'सामान्य देणगी',
          pan: req.pan || '',
          mode: req.mode || 'Cash',
          refNo: req.refNo || '',
          receiverName: req.receiverName || confirmedBy,
          status: 'Paid',
          date: req.date || new Date().toLocaleDateString('mr-IN'),
          confirmedBy,
          createdAt: nowTs,
          updatedAt: nowTs
        };
        state.registrations.donations.push(newDon);
        recordUsedNumbersFromState();
        req.status = 'confirmed';
        req.confirmedBy = confirmedBy;
        req.confirmedAt = new Date().toLocaleDateString('mr-IN');
        req.generatedReceiptNo = receiptNo;
        req.generatedRecordId = newDon.id;
        req.updatedAt = nowTs;
        saveState();
        renderAll();
        if (typeof openDonationReceiptModal === 'function') {
          openDonationReceiptModal(newDon.id);
        }
        showToast(`✔ देणगी Confirm झाली! पावती क्र.: ${receiptNo}`);
      } else {
        const receiptNo = getNextVarganiReceiptNo();
        if (!Array.isArray(state.registrations.vargani)) state.registrations.vargani = [];
        const parts = getVarganiParts(req);
        const passCodes = [];
        const takenPasses = getAllUsedPassSet();
        for (let i = 0; i < parts.totalPasses; i++) {
          const pCode = getNextPassCode(takenPasses);
          takenPasses.add(pCode.toUpperCase());
          passCodes.push(pCode);
        }
        const newVar = {
          id: uid('V'),
          receiptNo,
          name: req.name,
          mobile: req.mobile || '',
          area: req.area || '',
          familyCount: Number(req.familyCount) || 1,
          varganiAmount: parts.varganiAmt,
          extraHaldiPasses: parts.extraPasses,
          haldiAmount: parts.haldiAmt,
          amount: parts.totalAmt,
          mode: req.mode || 'Cash',
          refNo: req.refNo || '',
          receiverName: req.receiverName || confirmedBy,
          status: 'Paid',
          passCodes,
          laniClaims: {},
          date: req.date || new Date().toLocaleDateString('mr-IN'),
          confirmedBy,
          createdAt: nowTs,
          updatedAt: nowTs
        };
        state.registrations.vargani.push(newVar);
        recordUsedNumbersFromState();
        req.status = 'confirmed';
        req.confirmedBy = confirmedBy;
        req.confirmedAt = new Date().toLocaleDateString('mr-IN');
        req.generatedReceiptNo = receiptNo;
        req.generatedRecordId = newVar.id;
        req.updatedAt = nowTs;
        saveState();
        renderAll();
        if (typeof openReceiptModal === 'function') {
          openReceiptModal(newVar.id);
        }
        showToast(`✔ वर्गणी Confirm झाली! पावती क्र.: ${receiptNo} व ${parts.totalPasses} पास तयार.`);
      }
    }

    function rejectMemberPaymentRequest(reqId) {
      if (!canVerifyMembers()) return;
      const req = (state.pendingPaymentRequests || []).find(r => r.id === reqId);
      if (!req) return;
      openConfirmModal(
        'पेमेंट विनंती नाकारायची का?',
        `'${req.name}' यांची ${formatINR(req.amount)} (${req.kind === 'donation' ? 'देणगी' : 'वर्गणी'}) पेमेंट विनंती नाकारली जाईल आणि डेटा सेव्ह/पावती तयार होणार नाही.`,
        () => {
          req.status = 'rejected';
          req.rejectedBy = userSession.name || userSession.role || 'कार्यकर्ता';
          req.rejectedAt = new Date().toLocaleDateString('mr-IN');
          req.updatedAt = Date.now();
          saveState();
          renderAll();
          showToast('पेमेंट विनंती नाकारली गेली.');
        }
      );
    }

    function renderPendingPaymentRequestsPanel() {
      if (!canVerifyMembers()) return '';
      const allReqs = Array.isArray(state.pendingPaymentRequests) ? state.pendingPaymentRequests : [];
      const pending = allReqs.filter(r => isPaymentRequestForMe(r));
      const anyPending = allReqs.filter(r => r && r.status === 'pending_confirmation');
      const listToShow = pending.length ? pending : anyPending;
      if (!listToShow.length) {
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
          <div class="text-xs font-bold text-emerald-950">🧾 सदस्य वर्गणी / देणगी Payment Confirmation विनंत्या (${listToShow.length})</div>
          <p class="text-[11px] text-emerald-900/85">कार्यकर्त्यांनी <strong>Confirm &amp; Generate Receipt</strong> दाबल्यावरच वर्गणी/देणगी मुख्य हिशेबात सेव्ह होईल व अधिकृत पावती तयार होईल.</p>
          <div class="grid grid-cols-1 gap-2">
            ${listToShow.map(r => {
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

    function renderMemberPayVarganiDengiView() {
      const sam = typeof getActiveSammelan === 'function' ? getActiveSammelan() : null;
      const isCompleted = sam && sam.status === 'completed';
      const myMob = normMobile10(userSession.mobile);
      const myName = userSession.name || '';
      const kList = (Array.isArray(state.karyakartas) ? state.karyakartas : []).filter(k => k && k.name);
      const receiverOptions = kList.map(k => {
        const val = `${k.name}||${normMobile10(k.mobile)}`;
        const label = `${k.name}${k.area ? ' (' + k.area + ')' : ''}${k.mobile ? ' — ' + normMobile10(k.mobile) : ''}`;
        return `<option value="${esc(val)}">${esc(label)}</option>`;
      }).join('');

      const reqs = (Array.isArray(state.pendingPaymentRequests) ? state.pendingPaymentRequests : [])
        .filter(r => r && (normMobile10(r.submittedByMobile) === myMob || normMobile10(r.mobile) === myMob))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      const statusListHtml = reqs.length === 0
        ? `<p class="text-xs text-gray-500">तुम्ही अद्याप कोणतीही वर्गणी किंवा देणगी विनंती पाठवलेली नाही.</p>`
        : `<div class="space-y-2">
            ${reqs.map(r => {
              const kindLabel = r.kind === 'donation' ? '🎁 देणगी' : '🧾 वर्गणी';
              if (r.status === 'confirmed') {
                const docBtn = r.kind === 'donation'
                  ? `<button type="button" onclick="if(typeof openDonationReceiptModal==='function') openDonationReceiptModal('${esc(r.generatedRecordId)}')" class="px-3 py-1.5 text-[11px] font-bold text-white bg-navy rounded-lg hover:bg-navy-light">🧾 पावती पहा (${esc(r.generatedReceiptNo || '')})</button>`
                  : `<button type="button" onclick="if(typeof openReceiptModal==='function') openReceiptModal('${esc(r.generatedRecordId)}')" class="px-3 py-1.5 text-[11px] font-bold text-white bg-navy rounded-lg hover:bg-navy-light">🧾 पावती पहा (${esc(r.generatedReceiptNo || '')})</button>`;
                return `
                  <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
                    <div>
                      <div class="font-bold text-emerald-950">${kindLabel} — ${formatINR(r.amount)} • <span class="px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-950 text-[10px]">✔ Confirmed</span></div>
                      <div class="text-[11px] text-emerald-900/80">Receiver: <strong>${esc(r.receiverName || '-')}</strong> • पावती: <span class="font-mono">${esc(r.generatedReceiptNo || '-')}</span></div>
                    </div>
                    ${docBtn}
                  </div>
                `;
              }
              if (r.status === 'rejected') {
                return `
                  <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs">
                    <div>
                      <div class="font-bold text-red-900">${kindLabel} — ${formatINR(r.amount)} • <span class="px-2 py-0.5 rounded-full bg-red-200 text-red-950 text-[10px]">✕ Rejected</span></div>
                      <div class="text-[11px] text-red-800">Receiver: <strong>${esc(r.receiverName || '-')}</strong> — पेमेंट Confirm झालेले नाही.</div>
                    </div>
                  </div>
                `;
              }
              return `
                <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs">
                  <div>
                    <div class="font-bold text-amber-950">${kindLabel} — ${formatINR(r.amount)} • <span class="px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 text-[10px]">⏳ Pending Confirmation</span></div>
                    <div class="text-[11px] text-amber-900/85">Receiver कार्यकर्ता <strong>${esc(r.receiverName || '-')}</strong> यांनी Confirm केल्यावरच डेटा सेव्ह व पावती तयार होईल.</div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>`;

      if (isCompleted) {
        return `<div class="p-4 rounded-xl bg-gray-100 border border-gray-300 text-xs text-gray-700 font-semibold">🔒 हे संमेलन पूर्ण झाले आहे (Completed). नवीन वर्गणी/देणगी विनंती बंद आहे.</div>`;
      }

      const isVar = memberPaySubTab !== 'donation';

      return `
        <div class="space-y-4 ufx-animate-page">
          <div class="p-4 sm:p-5 rounded-2xl border border-gold/35 bg-white shadow-xs space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
              <div>
                <h3 class="text-sm sm:text-base font-bold text-navy">💳 वर्गणी व देणगी भरणा विनंती (Member Vargani / Dengi)</h3>
                <p class="text-[11px] text-gray-600 mt-0.5">पेमेंट तपशील पाठवल्यानंतर <strong>कार्यकर्ता Confirm</strong> करतील; त्यानंतरच डेटा सेव्ह होईल आणि अधिकृत पावती तयार होईल.</p>
              </div>
              <div class="flex gap-1.5 p-1 bg-stone-100 rounded-xl border border-stone-200 text-xs">
                <button type="button" onclick="setMemberPaySubTab('vargani')" class="px-3 py-1.5 rounded-lg font-bold ${isVar ? 'bg-navy text-white' : 'text-gray-700'}">🧾 वर्गणी (₹500)</button>
                <button type="button" onclick="setMemberPaySubTab('donation')" class="px-3 py-1.5 rounded-lg font-bold ${!isVar ? 'bg-emerald-700 text-white' : 'text-gray-700'}">🎁 देणगी (Dengi)</button>
              </div>
            </div>

            ${isVar ? `
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">सदस्याचे पूर्ण नाव *</label>
                  <input id="mv-name" type="text" value="${esc(myName)}" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">मोबाईल नंबर *</label>
                  <input id="mv-mobile" type="tel" value="${esc(myMob)}" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">विभाग / एरिया</label>
                  <input id="mv-area" type="text" placeholder="उदा. पालडी / मेघाणीनगर" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">कुटुंबातील व्यक्ती संख्या</label>
                  <input id="mv-family-count" type="number" min="1" max="30" value="1" oninput="updateMemberVarganiCalcPreview()" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">अतिरिक्त हळदीकुंकू पास (₹50 / पास)</label>
                  <input id="mv-extra-passes" type="number" min="0" max="20" value="0" oninput="updateMemberVarganiCalcPreview()" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">पेमेंट पद्धत (Mode) *</label>
                  <select id="mv-mode" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                    <option value="Cash">Cash (रोख)</option>
                    <option value="UPI">UPI (GPay / PhonePe / Paytm)</option>
                    <option value="Bank">Bank Transfer</option>
                  </select>
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-gray-700 mb-1">Receiver कार्यकर्ता (ज्यांच्याकडे वर्गणी दिली) *</label>
                  <select id="mv-receiver" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                    <option value="">-- Receiver कार्यकर्ता निवडा --</option>
                    ${receiverOptions}
                  </select>
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">UTR / Ref नंबर (Optional)</label>
                  <input id="mv-ref" type="text" placeholder="UPI असल्यास UTR टाका" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
              </div>
              <div id="mv-calc-preview" class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                वर्गणी: <strong>₹500</strong> + अतिरिक्त हळदीकुंकू पास (0 × ₹50): <strong>₹0</strong> = एकूण: <strong class="text-emerald-800">₹500</strong> (1 पास, कुटुंब: 1)
              </div>
              <button type="button" onclick="submitMemberPaymentRequest('vargani')" class="w-full py-2.5 text-sm font-bold text-white bg-navy rounded-xl hover:bg-navy-light shadow-sm">
                📤 वर्गणी Confirmation साठी पाठवा
              </button>
            ` : `
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">देणगीदाराचे पूर्ण नाव *</label>
                  <input id="md-name" type="text" value="${esc(myName)}" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">मोबाईल नंबर *</label>
                  <input id="md-mobile" type="tel" value="${esc(myMob)}" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">देणगी रक्कम (₹) *</label>
                  <input id="md-amount" type="number" min="1" placeholder="उदा. 1100" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">देणगीचा हेतु (Purpose)</label>
                  <input id="md-purpose" type="text" value="सामान्य देणगी" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">पेमेंट पद्धत (Mode) *</label>
                  <select id="md-mode" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                    <option value="Cash">Cash (रोख)</option>
                    <option value="UPI">UPI (GPay / PhonePe / Paytm)</option>
                    <option value="Bank">Bank Transfer</option>
                  </select>
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">PAN नंबर (Optional)</label>
                  <input id="md-pan" type="text" placeholder="ABCDE1234F" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg uppercase" />
                </div>
                <div class="sm:col-span-2">
                  <label class="block font-semibold text-gray-700 mb-1">Receiver कार्यकर्ता (ज्यांच्याकडे देणगी दिली) *</label>
                  <select id="md-receiver" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                    <option value="">-- Receiver कार्यकर्ता निवडा --</option>
                    ${receiverOptions}
                  </select>
                </div>
                <div>
                  <label class="block font-semibold text-gray-700 mb-1">UTR / Ref नंबर (Optional)</label>
                  <input id="md-ref" type="text" placeholder="UPI असल्यास UTR टाका" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
                </div>
              </div>
              <button type="button" onclick="submitMemberPaymentRequest('donation')" class="w-full py-2.5 text-sm font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 shadow-sm">
                📤 देणगी Confirmation साठी पाठवा
              </button>
            `}
          </div>

          <div class="p-4 sm:p-5 rounded-2xl border border-stone-200 bg-white space-y-3">
            <h4 class="text-sm font-bold text-navy">तुमच्या पाठवलेल्या वर्गणी व देणगी विनंत्या (${reqs.length})</h4>
            ${statusListHtml}
          </div>
        </div>
      `;
    }

    function renderMemberPortalView() {
      const profiles = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
      if (isMemberRole()) {
        const myMob = normMobile10(userSession.mobile);
        const myAcc = myMob ? (state.memberAccounts || []).find(m => normMobile10(m.mobile) === myMob) : null;
        if (myAcc && (myAcc.status === 'payment_pending' || myAcc.status === 'payment_submitted' || (myAcc.memberType === 'new' && myAcc.feeStatus !== 'confirmed'))) {
          return renderNewMemberFeeGate(myAcc);
        }
      }
      const myProfile = isMemberRole() ? (profiles.find(p => isOwnMemberProfile(p)) || null) : null;
      const hasRegisteredFamily = !!myProfile;

      const isEditTab = memberModeTab === 'edit' || (isMemberRole() && hasRegisteredFamily && regMemberEditMode);
      const isNew = memberModeTab === 'new' && !(isMemberRole() && hasRegisteredFamily);
      const isReg = memberModeTab === 'registered';
      const isCulturalTab = memberModeTab === 'cultural';
      const isStudentTab = memberModeTab === 'student';
      const isSammelanTab = memberModeTab === 'sammelan';
      const isPayTab = memberModeTab === 'pay';
      const isTncTab = memberModeTab === 'tnc';
      const totalRegCount = profiles.length;

      const firstCardHtml = isMemberRole() && hasRegisteredFamily
        ? `<button type="button" onclick="memberModeTab='edit'; startEditRegisteredMember('${myProfile.id}');" title="Edit Member Details"
            class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
              isEditTab
                ? 'heritage-hero-bg text-white border-transparent shadow-md'
                : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
            }">
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm sm:text-base font-bold ${isEditTab ? 'text-white' : 'text-navy'}">✏️ Edit Member Details</span>
              <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isEditTab ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
            </div>
            <div class="text-xs ${isEditTab ? 'text-white/90' : 'text-gray-600'} mt-1.5">तुमची नोंदणी व कुटुंबाची माहिती अपडेट करण्यासाठी क्लिक करा</div>
          </button>`
        : `<button type="button" onclick="setMemberModeTab('new')" title="${isMemberRole() ? 'Register Your Family Details' : 'New Registration'}"
            class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
              isNew
                ? 'heritage-hero-bg text-white border-transparent shadow-md'
                : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
            }">
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm sm:text-base font-bold ${isNew ? 'text-white' : 'text-navy'}">${isMemberRole() ? '➕ Register Your Family Details' : '➕ New Registration (नवीन नोंदणी)'}</span>
              <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isNew ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
            </div>
            <div class="text-xs ${isNew ? 'text-white/90' : 'text-gray-600'} mt-1.5">${isMemberRole() ? 'तुमची कुटुंबाची माहिती नोंदवण्यासाठी क्लिक करा' : 'नवीन सदस्य व कुटुंबाची माहिती नोंदवण्यासाठी क्लिक करा'}</div>
          </button>`;

      const regCardSubtext = isMemberRole()
        ? 'नोंदणीकृत सदस्यांची दर्शिका पहा'
        : 'एकूण समाजाची दर्शिका पहा व स्वतःच्या कुटुंबाची माहिती Edit करा';

      let activeSectionHtml = '';
      if (isEditTab && isMemberRole() && hasRegisteredFamily) {
        regMemberFoundId = myProfile.id;
        activeSectionHtml = renderRegisteredMemberLookupView();
      } else if (isNew) {
        activeSectionHtml = renderNewMemberRegistrationForm();
      } else if (isReg) {
        activeSectionHtml = renderRegisteredMemberLookupView();
      } else if (isCulturalTab) {
        activeSectionHtml = renderMemberCulturalView();
      } else if (isStudentTab) {
        activeSectionHtml = renderMemberStudentView();
      } else if (isSammelanTab) {
        activeSectionHtml = renderMemberSammelanInfoAndPassView();
      } else if (isPayTab) {
        activeSectionHtml = renderMemberPayVarganiDengiView();
      } else if (isTncTab) {
        activeSectionHtml = renderMemberTermsCardView();
      }

      return `
        <div class="max-w-5xl mx-auto space-y-5">
          <div class="heritage-hero-bg rounded-2xl p-4 sm:p-5 text-white relative overflow-hidden shadow-md border border-gold/40">
            <svg class="absolute bottom-0 right-0 w-64 h-16 opacity-15 pointer-events-none" viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0,100 L0,65 L40,65 L40,78 L80,78 L80,48 L135,48 L135,74 L190,74 L190,42 L250,42 L250,72 L305,72 L305,56 L360,56 L360,100 Z" fill="#FDE68A"/>
            </svg>
            <div class="relative z-10 flex items-center gap-3.5">
              <div class="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white p-1 border-2 border-gold-light shadow-md shrink-0">
                <img src="${OFFICIAL_LOGO_URL}" alt="लोगो" class="w-full h-full object-contain rounded-full" />
              </div>
              <div>
                <h2 class="text-lg sm:text-xl font-bold text-white">Sindhudurg Mitra Mandal Trust</h2>
                <p class="text-[11px] text-amber-200 font-semibold mt-0.5">Trust Reg. No.: GUJ/23664/AHMEDABAD • Society Reg. No.: F/23245/Ahmedabad (Dt. 30/10/2026)</p>
                <p class="text-xs text-white/90 mt-0.5">सदस्य पोर्टल • लॉगिन मोबाईल: <strong>${esc(normMobile10(userSession.mobile) || '-')}</strong></p>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            ${firstCardHtml}

            <button type="button" onclick="setMemberModeTab('registered')" title="${isMemberRole() ? 'Registered Member Directory' : 'नोंदणीकृत सदस्यांची दर्शिका पहा व स्वतःची माहिती एडिट करा (Registered Member)'}"
              class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
                isReg
                  ? 'bg-navy text-white border-navy shadow-md'
                  : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
              }">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm sm:text-base font-bold ${isReg ? 'text-white' : 'text-navy'}">📖 Registered Member (${totalRegCount})</span>
                <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isReg ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
              </div>
              <div class="text-xs ${isReg ? 'text-white/90' : 'text-gray-600'} mt-1.5">${regCardSubtext}</div>
            </button>

            <button type="button" onclick="setMemberModeTab('sammelan')" title="संमेलनाची माहिती, वर्गणी पावती व हळदीकुंकू पास पहा"
              class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
                isSammelanTab
                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-md'
                  : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
              }">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm sm:text-base font-bold ${isSammelanTab ? 'text-white' : 'text-navy'}">🎉 संमेलन माहिती, पावती व पास</span>
                <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isSammelanTab ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
              </div>
              <div class="text-xs ${isSammelanTab ? 'text-white/90' : 'text-gray-600'} mt-1.5">संमेलनाची तारीख, पत्ता, तुमची वर्गणी पावती व हळदीकुंकू पास पहा</div>
            </button>

            <button type="button" onclick="setMemberModeTab('cultural')" title="सांस्कृतिक कार्यक्रमात सहभाग नोंदवा"
              class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
                isCulturalTab
                  ? 'bg-bhagwa text-white border-bhagwa shadow-md'
                  : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
              }">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm sm:text-base font-bold ${isCulturalTab ? 'text-white' : 'text-navy'}">🎭 सांस्कृतिक कार्यक्रम सहभाग</span>
                <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isCulturalTab ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
              </div>
              <div class="text-xs ${isCulturalTab ? 'text-white/90' : 'text-gray-600'} mt-1.5">नृत्य, गाणे, नाटिका सहभागींची माहिती नोंदवा</div>
            </button>

            <button type="button" onclick="setMemberModeTab('student')" title="विद्यार्थी गुणगौरव व गुणपत्रिका फोटो अपलोड करा"
              class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
                isStudentTab
                  ? 'bg-indigo-700 text-white border-indigo-700 shadow-md'
                  : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
              }">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm sm:text-base font-bold ${isStudentTab ? 'text-white' : 'text-navy'}">🎓 विद्यार्थी गुणगौरव व गुणपत्रिका</span>
                <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isStudentTab ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
              </div>
              <div class="text-xs ${isStudentTab ? 'text-white/90' : 'text-gray-600'} mt-1.5">विद्यार्थ्याची माहिती भरा व मार्कशीटचा फोटो अपलोड करा</div>
            </button>

            <button type="button" onclick="setMemberModeTab('pay')" title="वर्गणी किंवा देणगी भरा व पावती मिळवा"
              class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
                isPayTab
                  ? 'bg-teal-700 text-white border-teal-700 shadow-md'
                  : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
              }">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm sm:text-base font-bold ${isPayTab ? 'text-white' : 'text-navy'}">💳 वर्गणी / देणगी भरा</span>
                <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isPayTab ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
              </div>
              <div class="text-xs ${isPayTab ? 'text-white/90' : 'text-gray-600'} mt-1.5">कार्यकर्त्याच्या Confirm नंतर डेटा सेव्ह व पावती तयार होईल</div>
            </button>

            <button type="button" onclick="setMemberModeTab('tnc')" title="ट्रस्टच्या नियम व अटी पहा (Terms & Conditions)"
              class="ufx-card p-4 sm:p-5 text-left rounded-2xl border-2 transition ${
                isTncTab
                  ? 'bg-amber-700 text-white border-amber-700 shadow-md'
                  : 'border-[#EAE4DC] bg-[#FAF7F3] hover:bg-white'
              }">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm sm:text-base font-bold ${isTncTab ? 'text-white' : 'text-navy'}">📜 Terms &amp; Conditions</span>
                <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs ${isTncTab ? 'bg-white/20 text-white' : 'bg-white text-navy'}">→</span>
              </div>
              <div class="text-xs ${isTncTab ? 'text-white/90' : 'text-gray-600'} mt-1.5">ट्रस्ट सदस्यत्व, वर्गणी, ऑडिट व पोर्टलचे सर्व नियम व अटी पहा</div>
            </button>
          </div>

          ${activeSectionHtml}
        </div>
      `;
    }

    function getKaryakartaDepositBreakdown(kName) {
      const target = String(kName || '').trim().toLowerCase();
      if (!target) return { total: 0, upi: 0, cash: 0, list: [] };
      const list = (state.karyakartaDeposits || []).filter(
        d => String(d.karyakartaName || '').trim().toLowerCase() === target
      );
      let total = 0, upi = 0, cash = 0;
      list.forEach(d => {
        const amt = Number(d.amount) || 0;
        const m = String(d.mode || 'Cash').trim().toLowerCase();
        total += amt;
        if (m === 'upi') upi += amt;
        else cash += amt;
      });
      return { total, upi, cash, list };
    }

    function getKaryakartaDepositTotal(kName) {
      return getKaryakartaDepositBreakdown(kName).total;
    }

    function getKaryakartaStats(kName) {
      const target = String(kName || '').trim().toLowerCase();
      let varganiPaid = 0, donPaid = 0, upiPaid = 0, cashPaid = 0, pendingFromMembers = 0, count = 0;
      const entries = [];

      (state.registrations.vargani || []).forEach(v => {
        if (String(v.receiverName || '').trim().toLowerCase() === target) {
          const amt = getVarganiParts(v).totalAmt;
          const modeNorm = String(v.mode || 'Cash').trim();
          const isUpi = modeNorm.toLowerCase() === 'upi';
          count++;
          if (v.status === 'Paid') {
            varganiPaid += amt;
            if (isUpi) upiPaid += amt;
            else cashPaid += amt;
          } else {
            pendingFromMembers += amt;
          }
          entries.push({
            id: v.id,
            type: 'वर्गणी',
            receiptNo: v.receiptNo || '-',
            memberName: v.name || '-',
            amount: amt,
            mode: isUpi ? 'UPI' : 'Cash',
            status: v.status || 'Pending',
            date: v.date || ''
          });
        }
      });

      (state.registrations.donations || []).forEach(d => {
        if (String(d.receiverName || '').trim().toLowerCase() === target) {
          const amt = Number(d.amount) || 0;
          const modeRaw = String(d.mode || 'Cash').trim();
          const isUpi = modeRaw.toLowerCase() === 'upi';
          const isCash = modeRaw.toLowerCase() === 'cash';
          count++;
          if (d.status === 'Paid') {
            donPaid += amt;
            if (isUpi) upiPaid += amt;
            else if (isCash) cashPaid += amt;
          } else {
            pendingFromMembers += amt;
          }
          entries.push({
            id: d.id,
            type: 'देणगी',
            receiptNo: d.receiptNo || '-',
            memberName: d.name || '-',
            amount: amt,
            mode: isUpi ? 'UPI' : (isCash ? 'Cash' : modeRaw),
            status: d.status || 'Pending',
            date: d.date || ''
          });
        }
      });

      const collected = varganiPaid + donPaid;
      const depInfo = getKaryakartaDepositBreakdown(kName);
      const deposited = depInfo.total;
      const depositedUpi = depInfo.upi;
      const depositedCash = depInfo.cash;
      const depositHistory = depInfo.list;
      const balanceDue = collected - deposited;
      return {
        varganiPaid, donPaid, upiPaid, cashPaid,
        collected, deposited, depositedUpi, depositedCash, depositHistory,
        balanceDue, pendingFromMembers, count, entries
      };
    }

    function openKaryakartaDepositModal(kName) {
      if (!isKhajindarOrAdmin()) return;
      const stats = getKaryakartaStats(kName);
      const target = String(kName || '').trim().toLowerCase();
      const history = (state.karyakartaDeposits || []).filter(
        d => String(d.karyakartaName || '').trim().toLowerCase() === target
      );

      const historyHtml = history.length === 0
        ? `<p class="text-[11px] text-gray-500">अद्याप कोणतीही जमा नोंद नाही.</p>`
        : `<div class="max-h-36 overflow-y-auto border border-gray-200 rounded divide-y divide-gray-100 text-xs">
            ${history.map(h => `
              <div class="px-2.5 py-1.5 flex items-center justify-between gap-2 bg-white">
                <div>
                  <span class="font-bold text-emerald-700">${formatINR(h.amount)}</span>
                  <span class="text-gray-500">(${esc(h.mode)} • ${esc(h.date)})</span>
                  ${h.remark ? `<div class="text-[11px] text-gray-500">${esc(h.remark)}</div>` : ''}
                </div>
                ${isAdminRole() ? `<button type="button" onclick="deleteKaryakartaDeposit('${h.id}', '${esc(kName)}')" class="text-[11px] text-red-600 hover:underline shrink-0" title="नोंद काढा (Delete)">🗑️ काढा</button>` : ''}
              </div>
            `).join('')}
          </div>`;

      const entriesListHtml = stats.entries.length === 0
        ? `<p class="text-[11px] text-gray-500">अद्याप कोणतीही पेमेंट नोंद नाही.</p>`
        : `<div class="max-h-44 overflow-y-auto border border-gray-200 rounded divide-y divide-gray-100 text-xs">
            ${stats.entries.map((en, idx) => `
              <div class="px-2.5 py-1.5 flex items-center justify-between gap-2 bg-white">
                <div class="min-w-0">
                  <div class="font-semibold text-gray-900 truncate">${idx + 1}. ${esc(en.memberName)} <span class="text-[10px] font-normal text-gray-500">(${esc(en.type)} • ${esc(en.receiptNo)})</span></div>
                  <div class="text-[10px] text-gray-500">${en.date ? esc(en.date) + ' • ' : ''}${en.status === 'Paid' ? '✔ जमा (Paid)' : '⏳ बाकी (Pending)'}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${en.mode === 'UPI' ? 'bg-indigo-50 text-indigo-800 border border-indigo-200' : 'bg-amber-50 text-amber-900 border border-amber-200'}">
                    ${en.mode === 'UPI' ? '📱 UPI' : '💵 Cash'}
                  </span>
                  <span class="font-bold text-navy">${formatINR(en.amount)}</span>
                </div>
              </div>
            `).join('')}
          </div>`;

      const bodyHtml = `
        <div class="grid grid-cols-3 gap-2 text-center text-xs">
          <div class="p-2.5 rounded-lg bg-navy-subtle border border-navy/15">
            <div class="text-[10px] text-gray-600">एकूण संकलन</div>
            <div class="font-bold text-sm text-navy">${formatINR(stats.collected)}</div>
            <div class="text-[10px] text-gray-600 mt-0.5">📱 ${formatINR(stats.upiPaid)} • 💵 ${formatINR(stats.cashPaid)}</div>
          </div>
          <div class="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
            <div class="text-[10px] text-emerald-800">खजानचीकडे जमा</div>
            <div class="font-bold text-sm text-emerald-800">${formatINR(stats.deposited)}</div>
            <div class="text-[10px] text-emerald-700 mt-0.5">📱 ${formatINR(stats.depositedUpi)} • 💵 ${formatINR(stats.depositedCash)}</div>
          </div>
          <div class="p-2.5 rounded-lg ${stats.balanceDue > 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'} border">
            <div class="text-[10px] ${stats.balanceDue > 0 ? 'text-red-800' : 'text-emerald-800'}">देणे बाकी</div>
            <div class="font-bold text-sm ${stats.balanceDue > 0 ? 'text-red-700' : 'text-emerald-700'}">${stats.balanceDue <= 0 ? '✔ ₹0' : formatINR(stats.balanceDue)}</div>
            <div class="text-[10px] text-gray-500 mt-0.5">${stats.count} नोंदी</div>
          </div>
        </div>

        <div class="space-y-1.5 pt-2 border-t border-gray-200">
          <div class="text-xs font-bold text-navy">१. कोणाकडून किती वर्गणी/देणगी घेतली (UPI / Cash यादी — ${stats.entries.length}):</div>
          ${entriesListHtml}
        </div>

        <div class="space-y-1.5 pt-2 border-t border-gray-200">
          <div class="text-xs font-bold text-emerald-800">२. खजानचीला जमा केलेला तपशील (UPI / Cash History — ${history.length}):</div>
          ${historyHtml}
        </div>

        <div class="space-y-2.5 pt-2.5 border-t border-gray-200 text-xs bg-stone-50 p-3 rounded-lg">
          <div class="font-bold text-navy">+ नवीन जमा रक्कम नोंदवा (Handover to Khajanchi)</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label class="block font-semibold text-gray-700 mb-1">जमा केलेली रक्कम (₹) *</label>
              <input id="kd-amount" type="number" min="1" value="${Math.max(0, stats.balanceDue)}" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">कोणत्या मोडमध्ये जमा केले? *</label>
              <select id="kd-mode" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
                <option value="Cash">💵 रोख (Cash)</option>
                <option value="UPI">📱 UPI</option>
                <option value="Bank Transfer">🏦 बँक ट्रान्सफर</option>
              </select>
            </div>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">शेरा / तपशील (Optional)</label>
            <input id="kd-remark" type="text" placeholder="उदा. खजानचींकडे रोख / UPI जमा केले" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white" />
          </div>
        </div>
      `;

      showEditModal(`कार्यकर्ता हिशेब: ${kName}`, bodyHtml, () => {
        const amtVal = requireInput('kd-amount', 'जमा केलेली रक्कम');
        if (!amtVal) return;
        const amt = Number(amtVal) || 0;
        if (amt <= 0) {
          showToast('कृपया योग्य रक्कम टाका', true);
          return;
        }
        if (!Array.isArray(state.karyakartaDeposits)) state.karyakartaDeposits = [];
        state.karyakartaDeposits.push({
          id: uid('KD'),
          karyakartaName: kName,
          amount: amt,
          mode: document.getElementById('kd-mode').value,
          remark: document.getElementById('kd-remark').value.trim(),
          receivedBy: userSession.name || 'खजिनदार',
          date: new Date().toLocaleDateString('mr-IN')
        });
        saveState();
        renderAll();
        closeEditModal();
        showToast(`${kName} यांची ${formatINR(amt)} जमा नोंद सेव्ह झाली`);
      });
    }

    function deleteKaryakartaDeposit(depId, kName) {
      if (!isAdminRole()) return;
      markDeleted(depId);
      state.karyakartaDeposits = (state.karyakartaDeposits || []).filter(d => d.id !== depId);
      saveState();
      renderAll();
      openKaryakartaDepositModal(kName);
      showToast('जमा नोंद कायमची काढली गेली');
    }

    let karyakartaSummaryExpanded = true;
    function toggleKaryakartaSummary() {
      karyakartaSummaryExpanded = !karyakartaSummaryExpanded;
      renderAll();
    }

    function buildKaryakartaSummaryHTML() {
      if (!isKhajindarOrAdmin()) return '';
      const namesSet = new Map();
      (state.karyakartas || []).forEach(k => {
        const raw = String((k && k.name) || '').trim();
        const key = raw.toLowerCase();
        if (raw && !namesSet.has(key)) namesSet.set(key, raw);
      });
      (state.registrations.vargani || []).forEach(v => {
        const raw = (v.receiverName || 'नाव नोंदवलेले नाही').trim();
        const key = raw.toLowerCase();
        if (!namesSet.has(key)) namesSet.set(key, raw);
      });
      (state.registrations.donations || []).forEach(d => {
        const raw = (d.receiverName || 'नाव नोंदवलेले नाही').trim();
        const key = raw.toLowerCase();
        if (!namesSet.has(key)) namesSet.set(key, raw);
      });
      (state.karyakartaDeposits || []).forEach(dep => {
        const raw = (dep.karyakartaName || '').trim();
        const key = raw.toLowerCase();
        if (raw && !namesSet.has(key)) namesSet.set(key, raw);
      });

      const names = Array.from(namesSet.values());

      let grandCollected = 0, grandDeposited = 0, grandDue = 0, grandUpi = 0, grandCash = 0;
      const rowsData = names.length === 0 ? [] : names.map(kName => {
        const s = getKaryakartaStats(kName);
        grandCollected += s.collected;
        grandDeposited += s.deposited;
        grandDue += s.balanceDue;
        grandUpi += s.upiPaid;
        grandCash += s.cashPaid;
        return { kName, ...s };
      });

      return `
        <div class="rounded border border-emerald-200 bg-emerald-50/40 p-3 sm:p-3.5 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-xs sm:text-sm font-bold text-navy">कार्यकर्तानिहाय संकलन व जमा-बाकी हिशेब (खजिनदार / अध्यक्ष)</h4>
              <p class="text-[11px] text-gray-600">प्रत्येक कार्यकर्त्याचे UPI व Cash संकलन, प्रत्येक पेमेंटची नोंद आणि देणे बाकी हिशेब.</p>
            </div>
            <div class="flex flex-wrap gap-1.5 text-[11px] font-semibold">
              <span class="px-2 py-0.5 rounded bg-white border border-gray-200 text-navy">एकूण: ${formatINR(grandCollected)}</span>
              <span class="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-900">📱 UPI: ${formatINR(grandUpi)}</span>
              <span class="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900">💵 Cash: ${formatINR(grandCash)}</span>
              <span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">जमा: ${formatINR(grandDeposited)}</span>
              <span class="px-2 py-0.5 rounded ${grandDue > 0 ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'}">देणे बाकी: ${formatINR(grandDue)}</span>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 pt-1">
            <span class="text-[11px] text-gray-600">${karyakartaSummaryExpanded ? 'सर्व कार्यकर्त्यांचा UPI/Cash संकलन तक्ता उघडा आहे.' : 'कार्यकर्तानिहाय UPI / Cash व प्रत्येक पेमेंटची यादी पाहण्यासाठी क्लिक करा.'}</span>
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" onclick="openPrintOptionsModal('karyakarta_collections')"
                class="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 shadow-xs transition">
                🖨️ कार्यकर्ता संकलन प्रिंट
              </button>
              <button type="button" onclick="toggleKaryakartaSummary()"
                class="px-3 py-1.5 text-xs font-semibold rounded-lg border transition ${
                  karyakartaSummaryExpanded
                    ? 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                    : 'bg-navy text-white border-navy hover:bg-navy-light shadow-xs'
                }">
                ${karyakartaSummaryExpanded ? '✕ तक्ता लपवा (Hide List)' : `📋 कार्यकर्ता यादी पहा (Show List - ${names.length})`}
              </button>
            </div>
          </div>
          ${karyakartaSummaryExpanded ? `
          <div class="table-scroll-hint text-[11px] text-gray-400 text-right">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto bg-white border border-gray-200 rounded">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-gray-50 border-b border-gray-200 text-gray-700 font-semibold">
                <tr>
                  <th class="py-2 px-2.5">कार्यकर्त्याचे नाव</th>
                  <th class="py-2 px-2.5 text-right">📱 UPI</th>
                  <th class="py-2 px-2.5 text-right">💵 Cash</th>
                  <th class="py-2 px-2.5 text-right">एकूण संकलन</th>
                  <th class="py-2 px-2.5 text-right">जमा / बाकी</th>
                  <th class="py-2 px-2.5 text-right">प्रत्येक पेमेंट / जमा</th>
                </tr>
              </thead>
              <tbody>
                ${rowsData.length === 0 ? `
                  <tr>
                    <td colspan="6" class="py-3 px-3 text-center text-gray-500 text-xs">
                      अद्याप कोणतीही कार्यकर्ता किंवा वर्गणी/देणगी नोंद नाही.
                    </td>
                  </tr>
                ` : rowsData.map((r, rIdx) => {
                  const detailRowId = 'krk-entries-' + rIdx;
                  const subEntriesHtml = r.entries.length === 0
                    ? '<div class="text-[11px] text-gray-500">कोणतीही पेमेंट नोंद नाही.</div>'
                    : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        ${r.entries.map((en, eIdx) => `
                          <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-white border border-gray-200 text-[11px]">
                            <div class="min-w-0">
                              <span class="font-semibold text-gray-900">${eIdx + 1}. ${esc(en.memberName)}</span>
                              <span class="text-gray-500"> (${esc(en.type)} • ${esc(en.receiptNo)})</span>
                              ${en.status !== 'Paid' ? '<span class="ml-1 text-[10px] text-red-600 font-semibold">[बाकी]</span>' : ''}
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                              <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${en.mode === 'UPI' ? 'bg-indigo-50 text-indigo-800 border border-indigo-200' : 'bg-amber-50 text-amber-900 border border-amber-200'}">
                                ${en.mode === 'UPI' ? '📱 UPI' : '💵 Cash'}
                              </span>
                              <span class="font-bold text-navy">${formatINR(en.amount)}</span>
                            </div>
                          </div>
                        `).join('')}
                      </div>`;
                  return `
                  <tr class="border-b border-gray-100">
                    <td class="py-2 px-2.5">
                      <button type="button" onclick="openKaryakartaDepositModal('${esc(r.kName)}')"
                        class="text-left font-bold text-navy underline hover:text-bhagwa-dark transition">
                        👤 ${esc(r.kName)} →
                      </button>
                      <div class="text-[10px] text-gray-500">वर्गणी: ${formatINR(r.varganiPaid)} • देणगी: ${formatINR(r.donPaid)} (${r.count} नोंदी)</div>
                    </td>
                    <td class="py-2 px-2.5 text-right font-semibold text-indigo-800 whitespace-nowrap">${formatINR(r.upiPaid)}</td>
                    <td class="py-2 px-2.5 text-right font-semibold text-amber-900 whitespace-nowrap">${formatINR(r.cashPaid)}</td>
                    <td class="py-2 px-2.5 text-right font-bold text-navy whitespace-nowrap">${formatINR(r.collected)}</td>
                    <td class="py-2 px-2.5 text-right whitespace-nowrap">
                      <div class="text-[11px] text-emerald-700 font-semibold">जमा: ${formatINR(r.deposited)}</div>
                      <div class="text-[11px] font-bold ${r.balanceDue > 0 ? 'text-red-700' : 'text-emerald-700'}">
                        ${r.balanceDue <= 0 ? '✔ ₹0 बाकी' : 'बाकी: ' + formatINR(r.balanceDue)}
                      </div>
                    </td>
                    <td class="py-2 px-2.5 text-right whitespace-nowrap space-x-1">
                      <button type="button" onclick="const el=document.getElementById('${detailRowId}'); if(el) el.classList.toggle('hidden');"
                        class="px-2 py-1 text-[11px] font-semibold text-navy bg-navy-subtle border border-navy/20 rounded hover:bg-navy hover:text-white">
                        🧾 नोंदी (${r.entries.length})
                      </button>
                      <button type="button" onclick="openKaryakartaDepositModal('${esc(r.kName)}')"
                        class="px-2.5 py-1 text-[11px] font-semibold text-white bg-navy rounded hover:bg-navy-light">
                        + जमा नोंदवा
                      </button>
                    </td>
                  </tr>
                  <tr id="${detailRowId}" class="hidden bg-stone-50/90 border-b border-gray-200">
                    <td colspan="6" class="p-2.5">
                      <div class="text-[11px] font-bold text-navy mb-1.5">${esc(r.kName)} — प्रत्येक पेमेंटची यादी (UPI / Cash):</div>
                      ${subEntriesHtml}
                    </td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          </div>
          ` : ''}
        </div>
      `;
    }
    const EVENT_DATE_ISO = '2027-01-24T09:00:00+05:30';
    let printMode = 'report';
    let laniScannerInstance = null;
    let laniCameraActive = false;
    let laniLastScanResult = null;
    let laniFilterMode = 'ALL';
    let laniSearchQuery = '';
    let laniAutoWhatsApp = true;
    let laniLastCameraCode = '';
    let laniLastCameraTime = 0;

    // Page Metadata (Adhava, Checklist & Velapatrak removed; Member Directory is Page 1)
    const PAGES = [
      { id: 1, title: 'सदस्य निर्देशिका', sub: 'Member Directory' },
      { id: 2, title: 'कमिटी रचना', sub: 'Committees' },
      { id: 3, title: 'नोंदणी व यादी', sub: 'Registrations' },
      { id: 4, title: 'अंदाजपत्रक व हिशेब', sub: 'Budget & Hisheb' },
      { id: 5, title: 'लाणी QR स्कॅनर', sub: 'Lani QR Module' },
      { id: 6, title: 'ट्रस्ट ऑडिट व प्रशासन', sub: 'Trust Pro & Audit' }
    ];

    const PHASES = [
      { id: 'P1', label: 'टप्पा १: डिसेंबर बुकिंग (२३ नोव्हें – ६ डिसें)' },
      { id: 'P2', label: 'टप्पा २: वर्गणी व नोंदणी (७ डिसें – २७ डिसें)' },
      { id: 'P3', label: 'टप्पा ३: जानेवारी खरेदी व आढावा (२८ डिसें – १० जाने)' },
      { id: 'P4', label: 'टप्पा ४: अंतिम तपासणी (११ जाने – १८ जाने)' },
      { id: 'P5', label: 'टप्पा ५: संमेलन दिवस (२२ जाने – २४ जाने)' },
      { id: 'P6', label: 'टप्पा ६: संमेलनानंतर हिशेब (Post-Event)' }
    ];

    const TASK_STATUSES = [
      'बाकी',
      'सुरू आहे',
      'पूर्ण',
      'अडचण आहे - सेक्रेटरींना कळवा'
    ];

    // ==================== DEFAULT SAMPLE DATA ====================
    function getDefaultState() {
      return {
        currentPage: 1,
        regSubTab: 'vargani',
        filters: { phase: 'ALL', committee: 'ALL', status: 'ALL' },

        orgLeadership: {
          presidentName: 'श्री संतोष विश्वास गावडे',
          presidentMobile: '99740 14229',
          vicePresidentName: 'श्री रविकांत गावडे',
          vicePresidentMobile: '99138 10081',
          secretaryName: 'श्री हेमंत राणे',
          secretaryMobile: '99250 64071',
          jointSecretaryName: 'श्री रुपेश राऊळ',
          jointSecretaryMobile: '84603 00774',
          treasurerName: 'श्री सुधीर पेडणेकर',
          treasurerMobile: '99980 02187',
          jointTreasurerName: 'श्री कृणाल परब',
          jointTreasurerMobile: '90338 28837'
        },

        committees: [
          {
            id: 'C1',
            name: 'आर्थिक व छपाई कमिटी',
            scope: 'रजिस्ट्रेशन व बँक स्टेटस, ₹५०० वर्गणी, पावतीबुक व दर्शिका छपाई',
            seniorName: '',
            seniorMobile: '',
            youngName: '',
            youngMobile: '',
            volunteers: '',
            notes: ''
          },
          {
            id: 'C2',
            name: 'हॉल व व्यवस्था कमिटी',
            scope: 'पालडी हॉल व्यवस्थापन, पिण्याचे पाणी, साउंड सिस्टम, फुलहार, स्वीट देणगीदार बॅनर',
            seniorName: '',
            seniorMobile: '',
            youngName: '',
            youngMobile: '',
            volunteers: '',
            notes: ''
          },
          {
            id: 'C3',
            name: 'भोजन कमिटी',
            scope: 'जेवणाचा मेनू फायनल करणे, केटरर बुकिंग, अंतिम लोकसंख्या',
            seniorName: '',
            seniorMobile: '',
            youngName: '',
            youngMobile: '',
            volunteers: '',
            notes: ''
          },
          {
            id: 'C4',
            name: 'कार्यक्रम व सत्कार कमिटी',
            scope: 'स्वागत व पात्र परिचय, सांस्कृतिक कार्यक्रम, इनाम, १०वी/१२वी/डिग्री विद्यार्थी सत्कार',
            seniorName: '',
            seniorMobile: '',
            youngName: '',
            youngMobile: '',
            volunteers: '',
            notes: ''
          },
          {
            id: 'C5',
            name: 'महिला व लाणी कमिटी',
            scope: 'हळदीकुंकू कार्यक्रम व लाणी व्यवस्था',
            seniorName: 'हेतल जोशी व लेडीज टीम',
            seniorMobile: '',
            youngName: '',
            youngMobile: '',
            volunteers: '',
            notes: 'हळदीकुंकू व लाणीचे संपूर्ण नियोजन'
          }
        ],

        tasks: [
          // Phase 1
          { id: 'T1', phase: 'P1', committeeId: 'C1', title: 'सभेचे निर्णय व कमिटी यादी WhatsApp ग्रुपवर शेअर करणे', owner: 'सेक्रेटरी (श्री)', deadline: '2026-11-25', status: 'बाकी', remark: '' },
          { id: 'T2', phase: 'P1', committeeId: 'C1', title: 'रजिस्ट्रेशन आणि बँक कामकाज स्टेटस तपासणे', owner: 'आर्थिक कमिटी', deadline: '2026-12-06', status: 'बाकी', remark: '' },
          { id: 'T3', phase: 'P1', committeeId: 'C1', title: '₹५०० वर्गणी निश्चित करून पावतीबुक व दर्शिका छपाईला देणे', owner: 'आर्थिक व छपाई कमिटी', deadline: '2026-11-30', status: 'बाकी', remark: '' },
          { id: 'T4', phase: 'P1', committeeId: 'C3', title: 'जेवणाचा मेनू फायनल करून केटरर बुक करणे', owner: 'भोजन कमिटी', deadline: '2026-12-06', status: 'बाकी', remark: '' },
          { id: 'T5', phase: 'P1', committeeId: 'C2', title: 'साउंड सिस्टम बुक करणे', owner: 'हॉल व व्यवस्था कमिटी', deadline: '2026-12-06', status: 'बाकी', remark: '' },

          // Phase 2
          { id: 'T6', phase: 'P2', committeeId: 'C1', title: 'डिजिटल निमंत्रण व वर्गणी तपशील ग्रुपवर पाठवणे', owner: 'सेक्रेटरी (श्री)', deadline: '2026-12-10', status: 'बाकी', remark: '' },
          { id: 'T7', phase: 'P2', committeeId: 'C1', title: 'पावतीबुकद्वारे वर्गणी संकलन सुरू करणे', owner: 'सर्व कमिटी सदस्य', deadline: '2026-12-27', status: 'बाकी', remark: '' },
          { id: 'T8', phase: 'P2', committeeId: 'C2', title: 'स्वीट देणगीदारांची नावे निश्चित करून बॅनर डिझाइनला देणे', owner: 'हॉल व व्यवस्था कमिटी', deadline: '2026-12-20', status: 'बाकी', remark: '' },
          { id: 'T9', phase: 'P2', committeeId: 'C4', title: 'सांस्कृतिक कार्यक्रमाची नोंदणी पूर्ण करणे', owner: 'कार्यक्रम व सत्कार कमिटी', deadline: '2026-12-27', status: 'बाकी', remark: '' },
          { id: 'T10', phase: 'P2', committeeId: 'C4', title: '१०वी, १२वी व डिग्री उत्तीर्ण विद्यार्थ्यांची नावे व गुणपत्रिका गोळा करणे', owner: 'कार्यक्रम व सत्कार कमिटी', deadline: '2026-12-27', status: 'बाकी', remark: '' },

          // Phase 3
          { id: 'T11', phase: 'P3', committeeId: 'C5', title: 'हळदीकुंकू साहित्य व नियोजन (हेतल जोशी व लेडीज टीम)', owner: 'हेतल जोशी व लेडीज टीम', deadline: '2027-01-05', status: 'बाकी', remark: '' },
          { id: 'T12', phase: 'P3', committeeId: 'C5', title: 'लाणी व्यवस्था व खरेदी', owner: 'महिला व लाणी कमिटी', deadline: '2027-01-05', status: 'बाकी', remark: '' },
          { id: 'T13', phase: 'P3', committeeId: 'C4', title: 'इनाम (बक्षिसे) व विद्यार्थी भेटवस्तू खरेदी', owner: 'कार्यक्रम व सत्कार कमिटी', deadline: '2027-01-08', status: 'बाकी', remark: '' },
          { id: 'T14', phase: 'P3', committeeId: 'C1', title: 'सर्व कमिट्यांची आढावा मीटिंग घेणे (अडचण असल्यास सेक्रेटरी श्री यांना कळवणे)', owner: 'अध्यक्ष / सेक्रेटरी (श्री)', deadline: '2027-01-10', status: 'बाकी', remark: '' },

          // Phase 4
          { id: 'T15', phase: 'P4', committeeId: 'C3', title: 'फायनल लोकसंख्या (Headcount) केटररला कळवणे', owner: 'भोजन कमिटी', deadline: '2027-01-15', status: 'बाकी', remark: '' },
          { id: 'T16', phase: 'P4', committeeId: 'C2', title: 'पालडी हॉलची प्रत्यक्ष पाहणी (पिण्याचे पाणी, खुर्च्या, स्टेज)', owner: 'हॉल व व्यवस्था कमिटी', deadline: '2027-01-15', status: 'बाकी', remark: '' },
          { id: 'T17', phase: 'P4', committeeId: 'C2', title: 'फुलहार ऑर्डर कन्फर्म करणे', owner: 'हॉल व व्यवस्था कमिटी', deadline: '2027-01-16', status: 'बाकी', remark: '' },
          { id: 'T18', phase: 'P4', committeeId: 'C2', title: 'स्वीट देणगीदार बॅनर प्रिंट करून ताब्यात घेणे', owner: 'हॉल व व्यवस्था कमिटी', deadline: '2027-01-17', status: 'बाकी', remark: '' },
          { id: 'T19', phase: 'P4', committeeId: 'C4', title: 'स्वागत समारंभ व पात्र परिचय यादी तयार करणे', owner: 'कार्यक्रम व सत्कार कमिटी', deadline: '2027-01-18', status: 'बाकी', remark: '' },

          // Phase 5
          { id: 'T20', phase: 'P5', committeeId: 'C2', title: 'हॉलवर बॅनर, पाणी, लाणी, बक्षिसे पोहोचवणे व साउंड चेक', owner: 'हॉल व व्यवस्था कमिटी', deadline: '2027-01-23', status: 'बाकी', remark: '' },
          { id: 'T21', phase: 'P5', committeeId: 'C1', title: '२४ जानेवारीला १.५ तास आधी हजर राहून नोंदणी/दर्शिका डेस्क लावणे', owner: 'सर्व कमिटी सदस्य', deadline: '2027-01-24', status: 'बाकी', remark: '' },

          // Phase 6
          { id: 'T22', phase: 'P6', committeeId: 'C1', title: 'सर्व बिले चुकती करून जमा-खर्चाचा हिशेब सादर करणे', owner: 'आर्थिक कमिटी', deadline: '2027-02-07', status: 'बाकी', remark: '' },
          { id: 'T23', phase: 'P6', committeeId: 'C1', title: 'मागील व या वर्षाच्या चुकांची नोंद करून पुढील वर्षासाठी सुधारणा लिहिणे', owner: 'अध्यक्ष / सेक्रेटरी (श्री)', deadline: '2027-02-07', status: 'बाकी', remark: '' }
        ],

        registrations: {
          vargani: [],
          donations: [],
          students: [],
          cultural: [],
          sweetDonors: [],
          seniorCitizens: []
        },

        budget: {
          previousYearBalance: 0,
          otherDonations: 0,
          expenses: [
            { id: 'E1', category: 'पालडी हॉल भाडे', vendor: 'पालडी सभागृह', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E2', category: 'केटरिंग / भोजन', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E3', category: 'साउंड सिस्टम', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E4', category: 'पावतीबुक व दर्शिका छपाई', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E5', category: 'स्वीट देणगीदार बॅनर', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E6', category: 'फुलहार', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E7', category: 'पिण्याचे पाणी', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E8', category: 'हळदीकुंकू साहित्य', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E9', category: 'लाणी', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E10', category: 'इनाम व विद्यार्थी बक्षिसे', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
            { id: 'E11', category: 'इतर खर्च', vendor: '', estimated: 0, actual: 0, advance: 0, status: 'बाकी' }
          ]
        },

        runSheet: [
          { id: 'R1', time: 'सकाळी ०९:०० - १०:००', activity: 'नोंदणी व दर्शिका वाटप (Registration & Desk)', responsible: 'आर्थिक व छपाई कमिटी', status: 'बाकी' },
          { id: 'R2', time: 'सकाळी १०:०० - १०:४५', activity: 'स्वागत समारंभ व पात्र परिचय', responsible: 'कार्यक्रम व सत्कार कमिटी', status: 'बाकी' },
          { id: 'R3', time: 'सकाळी १०:४५ - ११:३०', activity: 'विद्यार्थी गुणगौरव (१०वी / १२वी / डिग्री)', responsible: 'कार्यक्रम व सत्कार कमिटी', status: 'बाकी' },
          { id: 'R4', time: 'सकाळी ११:३० - ०१:००', activity: 'सांस्कृतिक कार्यक्रम व इनाम वितरण', responsible: 'कार्यक्रम व सत्कार कमिटी', status: 'बाकी' },
          { id: 'R5', time: 'दुपारी ०१:०० - ०१:३०', activity: 'हळदीकुंकू व लाणी कार्यक्रम', responsible: 'हेतल जोशी व लेडीज टीम', status: 'बाकी' },
          { id: 'R6', time: 'दुपारी ०१:३० - ०३:००', activity: 'स्नेहभोजन (Lunch)', responsible: 'भोजन कमिटी', status: 'बाकी' },
          { id: 'R7', time: 'दुपारी ०३:०० - ०३:१५', activity: 'आभार प्रदर्शन व समारोप', responsible: 'अध्यक्ष / सेक्रेटरी (श्री)', status: 'बाकी' }
        ],

        karyakartas: [],

        memberAccounts: [],

        memberProfiles: [],

        karyakartaDeposits: [],
        pendingPaymentRequests: [],

        escalations: [],

        deletedIds: [],
        usedReceiptNos: [],
        usedPassCodes: [],
        securityPins: {
          adminPin: 'SMM2027',
          khajindarPin: 'KHJ2027',
          karyakartaPin: 'KRK2027',
          adminUpdatedAt: 0,
          khajindarUpdatedAt: 0,
          karyakartaUpdatedAt: 0,
          updatedAt: 0
        },

        trustDetails: {
          certificateNo: '70526',
          formRef: 'Spl. C/C/BPT 2',
          regionAccount: 'અમદાવાદ',
          trustNameEnglish: 'Sindhudurg Mitra Mandal Trust',
          regNo: 'GUJ/23664/AHMEDABAD',
          societyRegNo: 'F/23245/Ahmedabad',
          societyRegDate: '30/10/2026',
          applicantName: 'સंतोष विश्वास गावडे',
          issueDate: '30/10/2026',
          authority: 'નાયબ ચેરિટી કમિશનર, અમદાવાદ પ્રદેશ, અમદાવાદ'
        },

        postEventReview: {
          wentWell: '',
          mistakes: '',
          improvements: ''
        }
      };
    }

    // ==================== STATE MANAGEMENT ====================
    let state = loadState();
    let pendingModalAction = null;
    let storageWarningShown = false;

    function loadState() {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          const def = getDefaultState();
          let safePage = Number(parsed.currentPage) || 1;
          if (safePage === 7) safePage = 5;
          else if (safePage < 1 || safePage > 6) safePage = 1;
          return {
            ...def,
            ...parsed,
            currentPage: safePage,
            filters: { ...def.filters, ...(parsed.filters || {}) },
            orgLeadership: (() => {
          const merged = { ...def.orgLeadership, ...(parsed.orgLeadership || {}) };
          if (!merged.presidentName && !merged.vicePresidentName && (!merged.secretaryName || merged.secretaryName === 'श्री') && !merged.treasurerName) {
            return { ...def.orgLeadership };
          }
          return merged;
        })(),
            registrations: { ...def.registrations, ...(parsed.registrations || {}) },
            deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
            usedReceiptNos: Array.isArray(parsed.usedReceiptNos) ? parsed.usedReceiptNos : [],
            usedPassCodes: Array.isArray(parsed.usedPassCodes) ? parsed.usedPassCodes : [],
            securityPins: { ...def.securityPins, ...(parsed.securityPins || {}) },
            budget: { ...def.budget, ...(parsed.budget || {}) },
            postEventReview: { ...def.postEventReview, ...(parsed.postEventReview || {}) },
            trustDetails: {
              ...def.trustDetails,
              ...(parsed.trustDetails || {}),
              trustNameEnglish: 'Sindhudurg Mitra Mandal Trust',
              regNo: 'GUJ/23664/AHMEDABAD',
              societyRegNo: 'F/23245/Ahmedabad',
              societyRegDate: '30/10/2026',
              issueDate: '30/10/2026'
            }
          };
        }
      } catch (err) {
        console.error('Failed to load state:', err);
      }
      return getDefaultState();
    }

    function saveState(showIndicator = true) {
      updateSidebarProgress();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        if (showIndicator) {
          const el = document.getElementById('autosave-indicator');
          if (el) {
            el.textContent = 'सेव्ह झाले (Saved)';
            el.classList.remove('opacity-50');
          }
          scheduleAutoDriveSync();
        }
      } catch (err) {
        console.error('Failed to save state:', err);
        const el = document.getElementById('autosave-indicator');
        if (el) {
          el.textContent = 'तात्पुरते सेव्ह (Session Only)';
        }
        if (!storageWarningShown) {
          storageWarningShown = true;
          showToast('ब्राउझर स्टोरेज बंद आहे — कृपया बॅकअप डाउनलोड करून ठेवा', true);
        }
      }
    }

    // ==================== HELPERS ====================
    function esc(str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function uid(prefix) {
      return prefix + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    }

    function formatINR(num) {
      const n = Number(num) || 0;
      return '₹' + n.toLocaleString('en-IN');
    }

    const EXTRA_HALDI_PASS_RATE = 50;

    function getVarganiParts(v) {
      const varganiAmt = Number(v.varganiAmount !== undefined ? v.varganiAmount : v.amount) || 0;
      const extraPasses = v.extraHaldiPasses !== undefined
        ? Math.max(0, Math.floor(Number(v.extraHaldiPasses) || 0))
        : Math.max(0, Math.round((Number(v.haldiAmount) || 0) / EXTRA_HALDI_PASS_RATE));
      const haldiAmt = v.extraHaldiPasses !== undefined
        ? extraPasses * EXTRA_HALDI_PASS_RATE
        : (Number(v.haldiAmount) || 0);
      const totalPasses = 1 + extraPasses;
      const totalAmt = varganiAmt + haldiAmt;
      return { varganiAmt, extraPasses, totalPasses, haldiAmt, totalAmt };
    }

    function getCommitteeName(id) {
      const c = state.committees.find(x => x.id === id);
      return c ? c.name : 'इतर';
    }

    function getPhaseLabel(id) {
      const p = PHASES.find(x => x.id === id);
      return p ? p.label : id;
    }

    function getStatusBadgeClass(status) {
      if (status === 'पूर्ण' || status === 'सोडवले' || status === 'पूर्ण भरले' || status === 'Paid') {
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      }
      if (status === 'सुरू आहे' || status === 'आगाऊ दिले') {
        return 'bg-amber-50 text-amber-800 border-amber-200';
      }
      if (status.startsWith('अडचण आहे') || status === 'प्रलंबित' || status === 'Pending') {
        return 'bg-red-50 text-red-800 border-red-200';
      }
      return 'bg-slate-100 text-slate-700 border-slate-200';
    }

    function showToast(msg, isError = false) {
      const box = document.getElementById('toast-box');
      const content = document.getElementById('toast-content');
      content.textContent = msg;
      content.className = isError
        ? 'px-4 py-2.5 rounded border text-xs font-medium shadow-md bg-red-700 text-white border-red-800'
        : 'px-4 py-2.5 rounded border text-xs font-medium shadow-md bg-navy text-white border-navy-dark';
      box.classList.remove('hidden');
      clearTimeout(window._toastTimer);
      window._toastTimer = setTimeout(() => box.classList.add('hidden'), 2800);
    }

    function requireInput(id, label) {
      const el = document.getElementById(id);
      if (!el) return null;
      const val = el.value.trim();
      if (!val) {
        showToast(`कृपया '${label}' भरा`, true);
        el.focus();
        el.classList.add('border-red-500');
        setTimeout(() => el.classList.remove('border-red-500'), 2000);
        return null;
      }
      return val;
    }

    // ==================== COUNTDOWN ====================
    function updateCountdown() {
      const now = new Date();
      const target = new Date(EVENT_DATE_ISO);
      const diffMs = target - now;
      const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
      const badge = document.getElementById('countdown-badge');
      if (!badge) return;
      if (days > 0) {
        badge.textContent = `${days} दिवस शिल्लक (Days Left)`;
      } else if (days === 0) {
        badge.textContent = 'आज संमेलन आहे! (Event Day)';
      } else {
        badge.textContent = `संमेलन संपन्न (${Math.abs(days)} दिवसांपूर्वी)`;
      }
    }

    // ==================== METRICS CALCULATOR ====================
    function computeMetrics() {
      const totalTasks = state.tasks.length;
      const doneTasks = state.tasks.filter(t => t.status === 'पूर्ण').length;
      const taskPct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
      const stuckTasks = state.tasks.filter(t => t.status.startsWith('अडचण आहे'));

      const totalCommittees = state.committees.length;
      const readyCommittees = state.committees.filter(
        c => c.seniorName.trim() !== '' && c.youngName.trim() !== ''
      ).length;

      const varganiPaid = state.registrations.vargani
        .filter(v => v.status === 'Paid')
        .reduce((sum, v) => sum + getVarganiParts(v).totalAmt, 0);
      const varganiPending = state.registrations.vargani
        .filter(v => v.status !== 'Paid')
        .reduce((sum, v) => sum + getVarganiParts(v).totalAmt, 0);
      const totalHeadcount = state.registrations.vargani
        .reduce((sum, v) => sum + (Number(v.familyCount) || 0), 0);

      const studentCount = state.registrations.students.length;
      const culturalCount = state.registrations.cultural.length;

      const donationsList = state.registrations.donations || [];
      const donationsPaid = donationsList
        .filter(d => d.status === 'Paid')
        .reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
      const donationsPending = donationsList
        .filter(d => d.status !== 'Paid')
        .reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

      const previousYearBalance = Number(state.budget.previousYearBalance) || 0;
      const otherDonations = Number(state.budget.otherDonations) || 0;
      const currentYearIncome = varganiPaid + donationsPaid + otherDonations;
      const totalIncome = previousYearBalance + currentYearIncome;
      const totalEstimated = state.budget.expenses.reduce((s, e) => s + (Number(e.estimated) || 0), 0);
      const totalActual = state.budget.expenses.reduce((s, e) => s + (Number(e.actual) || 0), 0);
      const totalAdvance = state.budget.expenses.reduce((s, e) => s + (Number(e.advance) || 0), 0);
      const netBalance = totalIncome - totalActual;

      return {
        totalTasks, doneTasks, taskPct, stuckTasks,
        totalCommittees, readyCommittees,
        varganiPaid, varganiPending, totalHeadcount,
        studentCount, culturalCount,
        donationsPaid, donationsPending, previousYearBalance, otherDonations, currentYearIncome, totalIncome, totalEstimated, totalActual, totalAdvance, netBalance
      };
    }

    function updateSidebarProgress() {
      const box = document.getElementById('sidebar-summary-body');
      if (!box) return;
      const m = computeMetrics();
      const memCount = Array.isArray(state.memberProfiles) ? state.memberProfiles.length : 0;
      if (isKhajindarOrAdmin()) {
        box.innerHTML = `
          <div class="flex justify-between"><span>नोंदणीकृत कुटुंबे:</span><strong class="text-navy">${memCount}</strong></div>
          <div class="flex justify-between"><span>एकूण उपलब्ध निधी:</span><strong class="text-emerald-700">${formatINR(m.totalIncome)}</strong></div>
          <div class="flex justify-between"><span>प्रत्यक्ष खर्च:</span><strong class="text-gray-800">${formatINR(m.totalActual)}</strong></div>
          <div class="flex justify-between"><span>निव्वळ शिल्लक:</span><strong class="${m.netBalance >= 0 ? 'text-emerald-700' : 'text-red-700'}">${formatINR(m.netBalance)}</strong></div>
        `;
      } else {
        box.innerHTML = `
          <div class="flex justify-between"><span>नोंदणीकृत कुटुंबे:</span><strong class="text-navy">${memCount}</strong></div>
          <div class="flex justify-between"><span>एकूण कमिट्या:</span><strong class="text-navy">${m.readyCommittees}/${m.totalCommittees}</strong></div>
          <div class="flex justify-between"><span>उपस्थिती (Headcount):</span><strong class="text-navy">${m.totalHeadcount} लोक</strong></div>
        `;
      }
    }

    // ==================== NAVIGATION ====================
    function getVisiblePages() {
      if (isKaryakartaRole()) {
        return [
          { id: 1, title: 'सदस्य Approval व यादी', sub: 'Approval' },
          { id: 3, title: 'नोंदणी व यादी', sub: 'Registrations' },
          { id: 5, title: 'लाणी QR स्कॅनर', sub: 'Lani QR' },
          { id: 6, title: 'सभा व ठराव (MOM)', sub: 'MOM' }
        ];
      }
      if (isKhajindarRole()) {
        return [
          { id: 1, title: 'सदस्य Approval व यादी', sub: 'Approval' },
          { id: 3, title: 'नोंदणी व यादी', sub: 'Registrations' },
          { id: 4, title: 'अंदाजपत्रक व हिशेब', sub: 'Budget & Hisheb' },
          { id: 6, title: 'ट्रस्ट ऑडिट व प्रशासन', sub: 'Trust Audit' }
        ];
      }
      return PAGES;
    }

    function renderNavigation() {
      const desktopNav = document.getElementById('desktop-nav');
      const mobileNav = document.querySelector('#mobile-nav > div');
      const visiblePages = getVisiblePages();

      const PAGE_ICONS = isKaryakartaRole()
        ? { 1: '✅', 3: '📝', 5: '📷', 6: '📜' }
        : isKhajindarRole()
          ? { 1: '✅', 3: '📝', 4: '💰', 6: '📊' }
          : { 1: '👥', 2: '🏛️', 3: '📝', 4: '💰', 5: '📷', 6: '📊' };
      const pendingMemCount = canVerifyMembers() ? getPendingMemberAccountsCount() : 0;

      desktopNav.innerHTML = visiblePages.map((p, idx) => {
        const active = state.currentPage === p.id;
        const icon = PAGE_ICONS[p.id] || '•';
        const dispNum = (isKaryakartaRole() || isKhajindarRole()) ? (idx + 1) : p.id;
        const badge = (p.id === 1 && pendingMemCount > 0)
          ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-400 text-amber-950 shrink-0">${pendingMemCount}</span>`
          : `<span class="text-[10px] uppercase tracking-wider shrink-0 ${active ? 'text-amber-200' : 'text-gray-400'}">${p.sub.split(' ')[0]}</span>`;
        return `
          <button type="button" onclick="goToPage(${p.id})" title="${esc(p.title)} (${esc(p.sub)})"
            class="w-full text-left px-3.5 py-2.5 rounded-xl text-sm transition flex items-center justify-between gap-2 ${
              active
                ? 'heritage-hero-bg text-white font-semibold shadow-sm'
                : 'text-gray-700 hover:bg-navy-subtle/80 hover:text-navy font-medium'
            }">
            <span class="flex items-center gap-2.5 min-w-0">
              <span class="w-6 h-6 rounded-lg text-xs flex items-center justify-center shrink-0 ${
                active ? 'bg-white/20 text-white' : 'bg-stone-100 text-gray-700'
              }">${icon}</span>
              <span class="truncate">${dispNum}. ${p.title}</span>
            </span>
            ${badge}
          </button>
        `;
      }).join('');

      mobileNav.innerHTML = visiblePages.map(p => {
        const active = state.currentPage === p.id;
        const icon = PAGE_ICONS[p.id] || '•';
        const mBadge = (p.id === 1 && pendingMemCount > 0)
          ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-400 text-amber-950">${pendingMemCount}</span>`
          : '';
        return `
          <button type="button" onclick="goToPage(${p.id})"
            class="px-3.5 py-1.5 rounded-full text-xs whitespace-nowrap transition flex items-center gap-1.5 ${
              active
                ? 'bg-navy text-white font-semibold shadow-sm'
                : 'bg-[#F4EFEA] text-gray-700 hover:bg-[#EAE2D9] font-medium'
            }">
            <span>${icon}</span>
            <span>${p.title}</span>
            ${mBadge}
          </button>
        `;
      }).join('');

      // Bottom prev/next buttons (respect visiblePages)
      const prevBtn = document.getElementById('btn-prev-page');
      const nextBtn = document.getElementById('btn-next-page');
      const ind = document.getElementById('page-indicator');
      const curIdx = Math.max(0, visiblePages.findIndex(p => p.id === state.currentPage));
      prevBtn.disabled = curIdx <= 0;
      nextBtn.disabled = curIdx >= visiblePages.length - 1;
      ind.textContent = `पान ${curIdx + 1} / ${visiblePages.length}`;
    }

    function goToPage(pageId) {
      const visiblePages = getVisiblePages();
      if (!visiblePages.some(p => p.id === pageId)) {
        pageId = visiblePages[0] ? visiblePages[0].id : 1;
      }
      if (isKaryakartaRole() && pageId === 6) {
        page6SubTab = 'mom';
      }
      stopLaniCamera();
      state.currentPage = pageId;
      window._triggerPageAnim = true;
      saveState(false);
      renderAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function navigateRelative(delta) {
      const visiblePages = getVisiblePages();
      const curIdx = visiblePages.findIndex(p => p.id === state.currentPage);
      const nextIdx = (curIdx === -1 ? 0 : curIdx) + delta;
      if (nextIdx >= 0 && nextIdx < visiblePages.length) {
        goToPage(visiblePages[nextIdx].id);
      }
    }

    // ==================== RENDER DISPATCHER ====================
    function applyDynamicLayoutPrefs() {
      const grid = document.getElementById('dyn-main-grid');
      const rail = document.getElementById('dyn-left-rail');
      if (!grid) return;
      if (isMemberRole()) {
        grid.classList.remove('has-sidebar');
        if (rail) rail.style.display = 'none';
      } else {
        grid.classList.add('has-sidebar');
        if (rail) rail.style.display = '';
      }
    }

    function renderAll() {
      try { syncLiveFeeFormFromTrust(); } catch (_) {}
      updateRoleHeaderUI();
      applyDynamicLayoutPrefs();
      const sidebar = document.getElementById('dyn-left-rail');
      const mobileNav = document.getElementById('mobile-nav');
      const bottomNav = document.getElementById('btn-prev-page')?.parentElement;
      const container = document.getElementById('page-container');

      if (isMemberRole()) {
        const myMob = normMobile10(userSession.mobile);
        const myAcc = myMob ? (state.memberAccounts || []).find(m => normMobile10(m.mobile) === myMob) : null;
        if (myAcc && myAcc.status !== 'approved' && myAcc.status !== 'payment_pending' && myAcc.status !== 'payment_submitted') {
          userSession = { loggedIn: false, role: 'member', name: '', mobile: '' };
          saveUserSession();
          applyLoginVisibility();
          showToast('तुमचे सदस्य खाते अद्याप मंजूर (Approved) नाही. कृपया कार्यकर्त्यांशी संपर्क साधा.', true);
          return;
        }
        if (sidebar) sidebar.style.display = 'none';
        if (mobileNav) mobileNav.style.display = 'none';
        if (bottomNav) bottomNav.style.display = 'none';
        container.innerHTML = renderMemberPortalView();
        return;
      } else {
        if (sidebar) sidebar.style.display = '';
        if (mobileNav) mobileNav.style.display = '';
        if (bottomNav) bottomNav.style.display = '';
      }

      if (isKaryakartaRole()) {
        const allowedIds = [1, 3, 5, 6];
        if (!allowedIds.includes(state.currentPage)) {
          state.currentPage = 1;
        }
        if (state.currentPage === 6) {
          page6SubTab = 'mom';
        }
      } else if (isKhajindarRole()) {
        const allowedIds = [1, 3, 4, 6];
        if (!allowedIds.includes(state.currentPage)) {
          state.currentPage = 4;
        }
      }

      renderNavigation();
      updateSidebarProgress();

      switch (state.currentPage) {
        case 1: container.innerHTML = renderPage1MemberDirectory(); break;
        case 2: container.innerHTML = renderPage2Committees(); break;
        case 3: container.innerHTML = renderPage4Registrations(); break;
        case 4: container.innerHTML = renderPage5Budget(); break;
        case 5: container.innerHTML = renderPage7LaniScannerModule(); break;
        case 6: container.innerHTML = renderPage6SammelansAndAudit(); break;
        default: container.innerHTML = renderPage1MemberDirectory(); break;
      }
      if (window._triggerPageAnim) {
        window._triggerPageAnim = false;
        container.classList.remove('ufx-animate-page');
        void container.offsetWidth;
        container.classList.add('ufx-animate-page');
      }
    }

    // ==================== REGISTERED MEMBER DIRECTORY ====================
    let memberDirectoryQuery = '';
    let memberDirectoryArea = 'ALL';
    let memberDirectoryPage = 1;
    const MEMBER_DIRECTORY_PAGE_SIZE = 10;

    function setMemberDirectoryQuery(value) {
      memberDirectoryQuery = value;
      memberDirectoryPage = 1;
      const box = document.getElementById('member-directory-results');
      if (box) box.innerHTML = renderMemberDirectoryResults();
    }

    function setMemberDirectoryFilter(field, value) {
      if (field === 'area') memberDirectoryArea = value;
      memberDirectoryPage = 1;
      const box = document.getElementById('member-directory-results');
      if (box) box.innerHTML = renderMemberDirectoryResults();
    }

    function setMemberDirectoryPage(page) {
      memberDirectoryPage = Math.max(1, Number(page) || 1);
      const box = document.getElementById('member-directory-results');
      if (box) {
        box.innerHTML = renderMemberDirectoryResults();
        box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function computeConsecutiveSpans(people, field) {
      const spans = new Array(people.length).fill(0);
      let i = 0;
      while (i < people.length) {
        const val = String(people[i][field] || '').trim().toLowerCase();
        let j = i + 1;
        while (j < people.length && String(people[j][field] || '').trim().toLowerCase() === val) {
          j++;
        }
        spans[i] = j - i;
        i = j;
      }
      return spans;
    }


    function isAdminOrKhajindarRole() {
      const r = String((typeof userSession !== 'undefined' && userSession?.role) || (typeof state !== 'undefined' && state?.currentRole) || '').toLowerCase();
      if (r === 'admin' || r === 'khajindar' || r === 'khajanchi') return true;
      if (typeof isAdminRole === 'function' && isAdminRole()) return true;
      if (typeof isKhajindarOrAdmin === 'function' && isKhajindarOrAdmin()) return true;
      return false;
    }

    function getNormMobileKey(val) {
      if (typeof normMobile10 === 'function') return normMobile10(val || '');
      return String(val || '').replace(/\D/g, '').slice(-10);
    }

    function archiveAndRemoveMemberLinked(acc, reason = 'Deleted by Admin') {
      if (!acc || typeof acc !== 'object') return;
      if (!Array.isArray(state.deletedMemberArchive)) state.deletedMemberArchive = [];

      const mobKey = getNormMobileKey(acc.mobile || '');
      const memId = String(acc.membershipId || '').trim().toUpperCase();
      const matchedProfiles = (Array.isArray(state.memberProfiles) ? state.memberProfiles : []).filter(p => {
        const pMob = getNormMobileKey(p?.mobile || '');
        const pId = String(p?.membershipId || '').trim().toUpperCase();
        return (mobKey && pMob && mobKey === pMob) || (memId && pId && memId === pId) || (acc.id && p?.id === acc.id);
      });

      const archiveKey = acc.id || memId || mobKey || ('ARCH-' + Date.now());
      const existingIdx = state.deletedMemberArchive.findIndex(x =>
        (x.id && acc.id && x.id === acc.id) ||
        (memId && String(x.membershipId || '').trim().toUpperCase() === memId) ||
        (mobKey && getNormMobileKey(x.mobile) === mobKey)
      );

      const snapshot = {
        archiveId: existingIdx >= 0 ? state.deletedMemberArchive[existingIdx].archiveId : ('DEL-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
        id: acc.id || archiveKey,
        membershipId: acc.membershipId || '',
        fullName: acc.fullName || acc.name || '-',
        mobile: acc.mobile || '',
        area: acc.area || '',
        accountSnapshot: JSON.parse(JSON.stringify(acc)),
        profileSnapshots: JSON.parse(JSON.stringify(matchedProfiles)),
        deletedAt: new Date().toISOString(),
        deletedBy: userSession?.name || userSession?.role || 'Admin',
        reason
      };

      if (existingIdx >= 0) state.deletedMemberArchive[existingIdx] = snapshot;
      else state.deletedMemberArchive.unshift(snapshot);

      state.memberAccounts = (state.memberAccounts || []).filter(m => {
        if (acc.id && m.id === acc.id) return false;
        const mMob = getNormMobileKey(m?.mobile || '');
        const mId = String(m?.membershipId || '').trim().toUpperCase();
        if (memId && mId && mId === memId) return false;
        if (mobKey && mMob && mMob === mobKey) return false;
        return true;
      });

      state.memberProfiles = (state.memberProfiles || []).filter(p => {
        if (acc.id && p.id === acc.id) return false;
        const pMob = getNormMobileKey(p?.mobile || '');
        const pId = String(p?.membershipId || '').trim().toUpperCase();
        if (memId && pId && pId === memId) return false;
        if (mobKey && pMob && pMob === mobKey) return false;
        return true;
      });
    }

    function restoreDeletedMemberFromArchive(archiveId) {
      if (!isAdminOrKhajindarRole()) {
        if (typeof showToast === 'function') showToast('फक्त Admin / Khajanchi हे नाव पुन्हा Add (Restore) करू शकतात.');
        return;
      }
      if (!Array.isArray(state.deletedMemberArchive)) state.deletedMemberArchive = [];
      const idx = state.deletedMemberArchive.findIndex(x => x.archiveId === archiveId || x.id === archiveId);
      if (idx < 0) return;

      const snap = state.deletedMemberArchive[idx];
      if (!Array.isArray(state.memberAccounts)) state.memberAccounts = [];
      if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];

      const restoredAcc = snap.accountSnapshot ? JSON.parse(JSON.stringify(snap.accountSnapshot)) : {
        id: snap.id || ('MA-' + Date.now()),
        membershipId: snap.membershipId || '',
        fullName: snap.fullName || '-',
        mobile: snap.mobile || '',
        area: snap.area || '',
        status: 'approved'
      };
      restoredAcc.status = 'approved';
      restoredAcc.restoredAt = new Date().toISOString();
      restoredAcc.restoredBy = userSession?.name || userSession?.role || 'Admin';

      const rMob = getNormMobileKey(restoredAcc.mobile || '');
      const rId = String(restoredAcc.membershipId || '').trim().toUpperCase();
      const alreadyAcc = state.memberAccounts.some(m =>
        (restoredAcc.id && m.id === restoredAcc.id) ||
        (rId && String(m?.membershipId || '').trim().toUpperCase() === rId) ||
        (rMob && getNormMobileKey(m?.mobile) === rMob)
      );
      if (!alreadyAcc) state.memberAccounts.push(restoredAcc);

      const profs = Array.isArray(snap.profileSnapshots) && snap.profileSnapshots.length
        ? snap.profileSnapshots
        : [{
            id: restoredAcc.id,
            membershipId: restoredAcc.membershipId || '',
            fullName: restoredAcc.fullName || '-',
            mobile: restoredAcc.mobile || '',
            area: restoredAcc.area || '',
            familyMembers: Array.isArray(restoredAcc.familyMembers) ? restoredAcc.familyMembers : []
          }];

      profs.forEach(p => {
        const copy = JSON.parse(JSON.stringify(p));
        const pMob = getNormMobileKey(copy?.mobile || '');
        const pId = String(copy?.membershipId || '').trim().toUpperCase();
        const exists = state.memberProfiles.some(x =>
          (copy.id && x.id === copy.id) ||
          (pId && String(x?.membershipId || '').trim().toUpperCase() === pId) ||
          (pMob && getNormMobileKey(x?.mobile) === pMob)
        );
        if (!exists) state.memberProfiles.push(copy);
      });

      state.deletedMemberArchive.splice(idx, 1);
      syncMemberAccountsToDirectory();
      if (typeof saveState === 'function') saveState();
      if (typeof renderPage === 'function') renderPage();
      if (typeof showToast === 'function') showToast('✅ Delete झालेले नाव व कुटुंब माहिती पुन्हा Add (Restore) झाली आहे.');
    }

    function syncMemberAccountsToDirectory() {
      if (!state || typeof state !== 'object') return;
      const accounts = Array.isArray(state.memberAccounts) ? state.memberAccounts : [];
      if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];
      const archive = Array.isArray(state.deletedMemberArchive) ? state.deletedMemberArchive : [];

      const approvedAccounts = accounts.filter(m => String(m?.status || '').toLowerCase() === 'approved');
      const approvedMobSet = new Set(approvedAccounts.map(a => getNormMobileKey(a?.mobile || '')).filter(Boolean));
      const approvedIdSet = new Set(approvedAccounts.map(a => String(a?.membershipId || '').trim().toUpperCase()).filter(Boolean));

      if (archive.length) {
        const archivedMobSet = new Set(archive.map(a => getNormMobileKey(a?.mobile || '')).filter(Boolean));
        const archivedIdSet = new Set(archive.map(a => String(a?.membershipId || '').trim().toUpperCase()).filter(Boolean));
        state.memberProfiles = state.memberProfiles.filter(p => {
          const pMob = getNormMobileKey(p?.mobile || '');
          const pId = String(p?.membershipId || '').trim().toUpperCase();
          if (approvedMobSet.has(pMob) || (pId && approvedIdSet.has(pId))) return true;
          if ((pMob && archivedMobSet.has(pMob)) || (pId && archivedIdSet.has(pId))) return false;
          return true;
        });
      }

      let changed = false;
      approvedAccounts.forEach(acc => {
        const accMob = getNormMobileKey(acc.mobile || '');
        const accId = String(acc.membershipId || '').trim().toUpperCase();
        const accName = String(acc.fullName || acc.name || '').trim();

        let prof = state.memberProfiles.find(p => {
          const pMob = getNormMobileKey(p?.mobile || '');
          const pId = String(p?.membershipId || '').trim().toUpperCase();
          return (accMob && pMob && accMob === pMob) || (accId && pId && accId === pId);
        });

        if (!prof) {
          prof = {
            id: acc.id || ('MP-' + (accMob || accId || Date.now())),
            membershipId: acc.membershipId || '',
            fullName: accName || '-',
            mobile: acc.mobile || '',
            area: acc.area || '',
            taluka: acc.taluka || '',
            gav: acc.gav || '',
            address: acc.address || '',
            education: acc.education || '',
            occupation: acc.occupation || '',
            gender: acc.gender || '',
            maritalStatus: acc.maritalStatus || '',
            age: acc.age || '',
            familyMembers: Array.isArray(acc.familyMembers) ? acc.familyMembers : [],
            approvedFromAccount: true,
            updatedAt: acc.updatedAt || Date.now()
          };
          state.memberProfiles.push(prof);
          changed = true;
        } else {
          if (acc.membershipId && !prof.membershipId) { prof.membershipId = acc.membershipId; changed = true; }
          if (accName && (!prof.fullName || prof.fullName === '-')) { prof.fullName = accName; changed = true; }
          if (acc.mobile && !prof.mobile) { prof.mobile = acc.mobile; changed = true; }
          if (acc.area && !prof.area) { prof.area = acc.area; changed = true; }
        }
      });

      return changed;
    }


    function deleteApprovedMemberLinkedById(accId) {
      if (!isAdminOrKhajindarRole()) {
        if (typeof showToast === 'function') showToast('फक्त Admin / Khajanchi हे नाव Delete करू शकतात.');
        return;
      }
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      archiveAndRemoveMemberLinked(acc, 'Deleted from Approved Members list');
      if (typeof saveState === 'function') saveState();
      if (typeof renderPage === 'function') renderPage();
      if (typeof showToast === 'function') showToast('🗑️ Member व कुटुंब माहिती (Directory) मधून Delete झाली. Archive मधून Restore करता येईल.');
    }

    function renderApprovedMembersLinkedTable() {
      if (!isAdminOrKhajindarRole()) return '';
      const approved = (Array.isArray(state.memberAccounts) ? state.memberAccounts : [])
        .filter(m => String(m?.status || '').toLowerCase() === 'approved');
      if (!approved.length) return '';

      const rows = approved.map(m => `
        <tr class="border-b border-stone-200">
          <td class="px-3 py-2 font-mono text-xs">${esc(m.membershipId || '-')}</td>
          <td class="px-3 py-2 font-semibold text-navy">${esc(m.fullName || m.name || m.memberName || '-')}</td>
          <td class="px-3 py-2 text-xs">${esc(m.mobile || '-')}</td>
          <td class="px-3 py-2 text-xs">${esc(m.area || '-')}</td>
          <td class="px-3 py-2 text-right">
            <button type="button" onclick="deleteApprovedMemberLinkedById('${esc(m.id)}')"
              class="px-2.5 py-1 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg">
              🗑️ Delete (Linked)
            </button>
          </td>
        </tr>
      `).join('');

      return `
        <section class="rounded-xl border border-navy/20 bg-white p-3.5 mt-2 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs sm:text-sm font-bold text-navy">
              👥 मंजूर सदस्य यादी (Approved Members — Linked Delete: ${approved.length})
            </div>
            <div class="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full font-semibold">
              Archived: ${(Array.isArray(state.deletedMemberArchive) ? state.deletedMemberArchive.length : 0)}
            </div>
          </div>
          <div class="overflow-x-auto mt-2.5 rounded-lg border border-stone-200">
            <table class="w-full text-left text-xs">
              <thead>
                <tr class="bg-stone-100 text-gray-700">
                  <th class="px-2 py-2">ID</th>
                  <th class="px-2 py-2">नाव</th>
                  <th class="px-2 py-2">मोबाईल</th>
                  <th class="px-2 py-2">विभाग</th>
                  <th class="px-2 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </section>
      `;
    }


    function openManualRecoverMemberModal() {
      if (!isAdminOrKhajindarRole()) {
        if (typeof showToast === 'function') showToast('फक्त Admin / Khajanchi हे करू शकतात.');
        return;
      }
      openEditModal('Delete झालेले Member पुन्हा Add / Recover करा', `
        <div class="space-y-3 text-xs">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">पूर्ण नाव (Full Name) *</label>
            <input id="rec-fullname" type="text" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="उदा. श्री. प्रणय हिंडलेकर" />
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block font-semibold text-gray-700 mb-1">मोबाईल (१० अंक)</label>
              <input id="rec-mobile" type="tel" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="9825000000" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">विभाग / Area</label>
              <input id="rec-area" type="text" class="w-full px-3 py-2 border border-gray-300 rounded-lg" placeholder="उदा. पालडी" />
            </div>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">Membership ID (पर्यायी)</label>
            <input id="rec-mid" type="text" class="w-full px-3 py-2 border border-gray-300 rounded-lg font-mono" placeholder="SMM-MEM-XXXX" />
          </div>
        </div>
      `, () => {
        const fullName = String(document.getElementById('rec-fullname')?.value || '').trim();
        if (!fullName) {
          if (typeof showToast === 'function') showToast('कृपया पूर्ण नाव टाका.');
          return;
        }
        const mobile = normMobile10(document.getElementById('rec-mobile')?.value || '');
        const area = String(document.getElementById('rec-area')?.value || '').trim();
        const mid = String(document.getElementById('rec-mid')?.value || '').trim() || ('SMM-MEM-' + String(Date.now()).slice(-4));
        if (!Array.isArray(state.memberAccounts)) state.memberAccounts = [];
        if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];
        const newId = 'MA-' + Date.now();
        state.memberAccounts.unshift({
          id: newId,
          membershipId: mid,
          fullName,
          mobile,
          area,
          status: 'approved',
          restoredAt: new Date().toISOString(),
          restoredBy: userSession?.name || userSession?.role || 'Admin'
        });
        if (!state.memberProfiles.some(p => (mobile && normMobile10(p.mobile) === mobile) || (p.fullName || p.name) === fullName)) {
          state.memberProfiles.unshift({
            id: 'MP-' + Date.now(),
            membershipId: mid,
            fullName,
            name: fullName,
            mobile,
            area
          });
        }
        closeEditModal();
        if (typeof saveState === 'function') saveState();
        if (typeof renderPage === 'function') renderPage();
        if (typeof showToast === 'function') showToast('✅ Member पुन्हा Add झाला.');
      });
    }

    function restoreAllDeletedMembersFromArchive() {
      if (!isAdminOrKhajindarRole()) {
        if (typeof showToast === 'function') showToast('फक्त Admin / Khajanchi हे करू शकतात.');
        return;
      }
      const archive = Array.isArray(state.deletedMemberArchive) ? [...state.deletedMemberArchive] : [];
      if (!archive.length) return;
      archive.forEach(item => {
        const key = item.archiveId || item.id;
        if (key) restoreDeletedMemberFromArchive(key);
      });
      if (typeof showToast === 'function') showToast(`✅ ${archive.length} Deleted Members पुन्हा Add / Recover झाले.`);
    }

    function removeDeletedMemberArchiveEntry(archiveId) {
      if (!isAdminOrKhajindarRole()) return;
      state.deletedMemberArchive = (state.deletedMemberArchive || []).filter(x => x.archiveId !== archiveId && x.id !== archiveId);
      if (typeof saveState === 'function') saveState();
      if (typeof renderPage === 'function') renderPage();
      if (typeof showToast === 'function') showToast('Archive मधून नोंद काढून टाकली.');
    }

    function filterDeletedArchiveRows(inputEl) {
      const q = String(inputEl?.value || '').trim().toLowerCase();
      document.querySelectorAll('#deleted-archive-tbody tr[data-search]').forEach(tr => {
        const hay = tr.getAttribute('data-search') || '';
        tr.style.display = (!q || hay.includes(q)) ? '' : 'none';
      });
    }

    function renderDeletedMembersArchivePanel() {
      if (!isAdminOrKhajindarRole()) return '';
      const archive = Array.isArray(state.deletedMemberArchive) ? state.deletedMemberArchive : [];
      if (!archive.length) {
        return `
          <section class="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span>🗄️ <strong>Deleted Members Archive (Recover / Re-Add):</strong> सध्या कोणतेही Delete झालेले Member नाहीत.</span>
            <button type="button" onclick="openManualRecoverMemberModal()"
              class="px-3 py-1.5 text-xs font-bold text-white bg-navy hover:bg-navy-light rounded-lg">
              + नाव / ID टाकून Add करा
            </button>
          </section>
        `;
      }

      const rows = archive.map(item => {
        const searchHay = `${item.membershipId || ''} ${item.fullName || ''} ${item.mobile || ''} ${item.area || ''}`.toLowerCase();
        const key = esc(item.archiveId || item.id || '');
        return `
          <tr data-search="${esc(searchHay)}" class="border-b border-stone-200">
            <td class="px-3 py-2 font-mono text-xs">${esc(item.membershipId || '-')}</td>
            <td class="px-3 py-2 font-semibold text-navy">${esc(item.fullName || '-')}</td>
            <td class="px-3 py-2 text-xs">${esc(item.mobile || '-')}</td>
            <td class="px-3 py-2 text-xs">${esc(item.area || '-')}</td>
            <td class="px-3 py-2 text-[11px] text-gray-500">${esc(item.deletedBy || 'Admin')}</td>
            <td class="px-3 py-2 text-right whitespace-nowrap space-x-1.5">
              <button type="button" onclick="restoreDeletedMemberFromArchive('${key}')"
                class="px-3 py-1 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg">
                ↩ Recover / Add
              </button>
              <button type="button" onclick="removeDeletedMemberArchiveEntry('${key}')"
                class="px-2 py-1 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg">
                ✕
              </button>
            </td>
          </tr>
        `;
      }).join('');

      return `
        <section class="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-sm font-bold text-navy">🗄️ Deleted Members Archive (Recover / Re-Add: ${archive.length})</h4>
              <p class="text-[11px] text-gray-600">इथून Admin / Khajanchi Delete झालेले Member पुन्हा Member Account व Directory मध्ये Add करू शकतात.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <input type="text" placeholder="नाव / ID / मोबाईल शोधा..." oninput="filterDeletedArchiveRows(this)"
                class="px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-lg" />
              <button type="button" onclick="restoreAllDeletedMembersFromArchive()"
                class="px-3 py-1.5 text-xs font-bold text-white bg-navy hover:bg-navy-light rounded-lg">
                ↩ सर्व Recover करा
              </button>
            </div>
          </div>
          <div class="overflow-x-auto rounded-lg border border-stone-200 bg-white">
            <table class="w-full text-left text-xs">
              <thead>
                <tr class="bg-stone-100 text-gray-700">
                  <th class="px-3 py-2">ID</th>
                  <th class="px-3 py-2">नाव</th>
                  <th class="px-3 py-2">मोबाईल</th>
                  <th class="px-3 py-2">विभाग</th>
                  <th class="px-3 py-2">Deleted By</th>
                  <th class="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody id="deleted-archive-tbody">${rows}</tbody>
            </table>
          </div>
        </section>
      `;
    }

    function renderApprovedMembersLinkedTable() {
      if (!isAdminOrKhajindarRole()) return '';
      const approved = (Array.isArray(state.memberAccounts) ? state.memberAccounts : [])
        .filter(m => String(m?.status || '').toLowerCase() === 'approved');
      if (!approved.length) return '';

      const rows = approved.map(m => `
        <tr class="border-b border-stone-200">
          <td class="px-3 py-2 font-mono text-xs">${esc(m.membershipId || '-')}</td>
          <td class="px-3 py-2 font-semibold text-navy">${esc(m.fullName || m.name || m.memberName || '-')}</td>
          <td class="px-3 py-2 text-xs">${esc(m.mobile || '-')}</td>
          <td class="px-3 py-2 text-xs">${esc(m.area || '-')}</td>
          <td class="px-3 py-2 text-right">
            <button type="button" onclick="deleteApprovedMemberLinkedById('${esc(m.id)}')"
              class="px-2.5 py-1 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg">
              🗑️ Delete (Linked)
            </button>
          </td>
        </tr>
      `).join('');

      return `
        <details class="rounded-xl border border-navy/20 bg-white p-3.5 mt-2">
          <summary class="cursor-pointer text-xs sm:text-sm font-bold text-navy">
            👥 मंजूर सदस्य यादी (Approved Members — Linked Delete: ${approved.length})
          </summary>
          <div class="overflow-x-auto mt-2.5 rounded-lg border border-stone-200">
            <table class="w-full text-left text-xs">
              <thead>
                <tr class="bg-stone-100 text-gray-700">
                  <th class="px-2 py-2">ID</th>
                  <th class="px-2 py-2">नाव</th>
                  <th class="px-2 py-2">मोबाईल</th>
                  <th class="px-2 py-2">विभाग</th>
                  <th class="px-2 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </details>
      `;
    }

    function renderDeletedMembersArchivePanel() {
      if (!isAdminOrKhajindarRole()) return '';
      const archive = Array.isArray(state.deletedMemberArchive) ? state.deletedMemberArchive : [];
      if (!archive.length) return '';

      const rows = archive.map(item => `
        <tr class="border-b border-stone-200">
          <td class="px-3 py-2 font-mono text-xs">${esc(item.membershipId || '-')}</td>
          <td class="px-3 py-2 font-semibold text-navy">${esc(item.fullName || '-')}</td>
          <td class="px-3 py-2 text-xs">${esc(item.mobile || '-')}</td>
          <td class="px-3 py-2 text-xs">${esc(item.area || '-')}</td>
          <td class="px-3 py-2 text-[11px] text-gray-500">${esc(item.deletedBy || 'Admin')}</td>
          <td class="px-3 py-2 text-right">
            <button type="button" onclick="restoreDeletedMemberFromArchive('${esc(item.archiveId)}')"
              class="px-3 py-1 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg">
              ↩ पुन्हा Add करा (Restore)
            </button>
          </td>
        </tr>
      `).join('');

      return `
        <section class="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-2.5 mt-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 class="text-xs sm:text-sm font-bold text-amber-950">🗂️ Delete झालेले Members (Admin Restore / Re-Add Archive)</h4>
              <p class="text-[11px] text-amber-900/80">चुकून delete झालेले नाव व कुटुंब तपशील इथून पुन्हा Approved List व निर्देशिकेत Add करता येतील.</p>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white border border-amber-300 text-amber-950">${archive.length}</span>
          </div>
          <div class="overflow-x-auto bg-white rounded-lg border border-amber-200">
            <table class="w-full text-left text-xs">
              <thead>
                <tr class="bg-amber-100/70 text-amber-950">
                  <th class="px-3 py-2">ID</th>
                  <th class="px-3 py-2">नाव</th>
                  <th class="px-3 py-2">मोबाईल</th>
                  <th class="px-3 py-2">विभाग</th>
                  <th class="px-3 py-2">Deleted By</th>
                  <th class="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </section>
      `;
    }

    function renderMemberDirectoryResults() {
      if (typeof syncMemberAccountsToDirectory === 'function') syncMemberAccountsToDirectory();
      const all = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
      const q = String(memberDirectoryQuery || '').trim().toLowerCase();
      const myMob = isMemberRole() ? normMobile10(userSession.mobile) : '';

      const filtered = all.filter(p => {
        const fam = Array.isArray(p.familyMembers) ? p.familyMembers : [];
        const searchable = [
          p.fullName, p.mobile, p.taluka, p.gav, p.area, p.address, p.education, p.occupation, p.gender, p.maritalStatus,
          ...fam.flatMap(f => [f.name, f.mobile, f.relation, f.gender, f.maritalStatus, f.education, f.occupation, f.area, f.taluka, f.gav, f.address])
        ].join(' ').toLowerCase();
        const areaMatch = memberDirectoryArea === 'ALL'
          || String(p.area || '').trim() === memberDirectoryArea
          || fam.some(f => String(f.area || '').trim() === memberDirectoryArea);
        return (!q || searchable.includes(q)) && areaMatch;
      }).sort((a, b) => {
        if (myMob) {
          const aOwn = isOwnMemberProfile(a) ? 0 : 1;
          const bOwn = isOwnMemberProfile(b) ? 0 : 1;
          if (aOwn !== bOwn) return aOwn - bOwn;
        }
        return String(a.fullName || '').localeCompare(String(b.fullName || ''), 'mr');
      });

      if (!filtered.length) {
        return `<div class="p-5 text-center text-sm text-gray-500 bg-white rounded-xl border border-stone-200">${all.length ? 'या शोधासाठी कोणतेही सदस्य सापडले नाहीत.' : 'अद्याप कोणत्याही सदस्याची नोंदणी झालेली नाही.'}</div>`;
      }

      const totalPersons = filtered.reduce((sum, p) => {
        const famLen = Array.isArray(p.familyMembers) ? p.familyMembers.length : 0;
        return sum + 1 + famLen;
      }, 0);

      const totalPages = Math.max(1, Math.ceil(filtered.length / MEMBER_DIRECTORY_PAGE_SIZE));
      if (memberDirectoryPage > totalPages) memberDirectoryPage = totalPages;
      if (memberDirectoryPage < 1) memberDirectoryPage = 1;
      const startIdx = (memberDirectoryPage - 1) * MEMBER_DIRECTORY_PAGE_SIZE;
      const endIdx = Math.min(startIdx + MEMBER_DIRECTORY_PAGE_SIZE, filtered.length);
      const pageItems = filtered.slice(startIdx, endIdx);

      const rowsHtml = pageItems.map((p, localIdx) => {
        const famIdx = startIdx + localIdx;
        const isOwn = isMemberRole() && isOwnMemberProfile(p);
        const fam = Array.isArray(p.familyMembers) ? p.familyMembers : [];
        const people = [
          {
            name: p.fullName || '-',
            relation: 'स्वतः (Self)',
            gender: p.gender || '-',
            maritalStatus: p.maritalStatus || '-',
            age: p.age || '-',
            education: p.education || '-',
            mobile: p.mobile || '-',
            area: p.area || '-',
            address: p.address || '-',
            taluka: p.taluka || '-',
            gav: p.gav || '-',
            occupation: p.occupation || '-',
            isPrimary: true
          },
          ...fam.map(f => {
            const loc = resolveFamilyMemberLocation(f, p);
            return {
              name: f.name || '-',
              relation: f.relation || '-',
              gender: f.gender || '-',
              maritalStatus: f.maritalStatus || '-',
              age: f.age || '-',
              education: f.education || '-',
              mobile: f.mobile || '-',
              area: loc.area || '-',
              address: loc.address || '-',
              taluka: loc.taluka || '-',
              gav: loc.gav || '-',
              occupation: f.occupation || '-',
              isPrimary: false
            };
          })
        ];

        const areaSpans = computeConsecutiveSpans(people, 'area');
        const addressSpans = computeConsecutiveSpans(people, 'address');
        const talukaSpans = computeConsecutiveSpans(people, 'taluka');
        const gavSpans = computeConsecutiveSpans(people, 'gav');


        const rowBg = isOwn ? 'bg-amber-50/90' : (famIdx % 2 === 1 ? 'bg-stone-50/50' : 'bg-white');

        return people.map((person, pIdx) => {
          const isLastInFamily = pIdx === people.length - 1;
          const borderCls = isLastInFamily ? 'border-b-2 border-stone-300' : 'border-b border-stone-100';
          const mergedBorder = (span) => (pIdx + span === people.length)
            ? 'border-b-2 border-stone-300'
            : 'border-b border-stone-100';

          const areaCell = areaSpans[pIdx] > 0
            ? `<td rowspan="${areaSpans[pIdx]}" class="py-2 px-3 whitespace-nowrap font-semibold text-navy align-middle border-l border-stone-100 ${mergedBorder(areaSpans[pIdx])}">${esc(person.area)}</td>`
            : '';
          const addressCell = addressSpans[pIdx] > 0
            ? `<td rowspan="${addressSpans[pIdx]}" class="py-2 px-3 min-w-[180px] text-gray-700 align-middle border-l border-stone-100 ${mergedBorder(addressSpans[pIdx])}">${esc(person.address)}</td>`
            : '';
          const talukaCell = talukaSpans[pIdx] > 0
            ? `<td rowspan="${talukaSpans[pIdx]}" class="py-2 px-3 whitespace-nowrap text-gray-700 align-middle border-l border-stone-100 ${mergedBorder(talukaSpans[pIdx])}">${esc(person.taluka)}</td>`
            : '';
          const gavCell = gavSpans[pIdx] > 0
            ? `<td rowspan="${gavSpans[pIdx]}" class="py-2 px-3 whitespace-nowrap text-gray-700 align-middle border-l border-stone-100 ${mergedBorder(gavSpans[pIdx])}">${esc(person.gav)}</td>`
            : '';

          const actionCell = isMemberRole()
            ? (pIdx === 0
                ? `<td rowspan="${people.length}" class="py-2 px-3 text-center whitespace-nowrap border-l border-b-2 border-stone-300 align-middle">
                    ${isOwn
                      ? `<button type="button" onclick="startEditRegisteredMember('${p.id}')" class="px-2.5 py-1 text-[11px] font-bold text-white bg-bhagwa rounded hover:bg-bhagwa-dark shadow-xs">✏️ Edit</button>`
                      : `<span class="text-[11px] text-gray-400">फक्त पहा</span>`
                    }
                  </td>`
                : '')
            : '';

          return `<tr class="${rowBg} ${borderCls} text-xs align-middle">
            ${pIdx === 0 ? `<td rowspan="${people.length}" class="py-2.5 px-3 text-center font-bold text-navy border-r border-b-2 border-stone-300 align-middle ${isOwn ? 'bg-amber-100/80' : 'bg-stone-50/80'}">${famIdx + 1}${isOwn ? '<div class="text-[10px] font-bold text-bhagwa-dark">तुमचे कुटुंब</div>' : ''}</td>` : ''}
            <td class="py-2 px-3 whitespace-nowrap ${person.isPrimary ? 'font-bold text-navy' : 'font-medium text-gray-800'}">${esc(person.name)}</td>
            <td class="py-2 px-3 whitespace-nowrap text-gray-700">${esc(person.relation)}</td>
            <td class="py-2 px-3 whitespace-nowrap text-gray-700">${esc(person.gender)}</td>
            <td class="py-2 px-3 whitespace-nowrap text-gray-700">${esc(person.maritalStatus)}</td>
            <td class="py-2 px-3 whitespace-nowrap text-center text-gray-700">${esc(person.age)}</td>
            <td class="py-2 px-3 whitespace-nowrap text-gray-700">${esc(person.education)}</td>
            <td class="py-2 px-3 whitespace-nowrap font-medium text-gray-800">${esc(person.mobile)}</td>
            ${areaCell}
            ${addressCell}
            ${talukaCell}
            ${gavCell}
            <td class="py-2 px-3 whitespace-nowrap text-gray-700 border-l border-stone-100">${esc(person.occupation)}</td>
            ${actionCell}
          </tr>`;
        }).join('');
      }).join('');

      const buildPageButtons = () => {
        if (totalPages <= 1) return '';
        const pages = [];
        for (let p = 1; p <= totalPages; p++) {
          if (p === 1 || p === totalPages || (p >= memberDirectoryPage - 1 && p <= memberDirectoryPage + 1)) {
            pages.push(p);
          } else if (pages[pages.length - 1] !== '...') {
            pages.push('...');
          }
        }
        return pages.map(p => {
          if (p === '...') return `<span class="px-1.5 text-xs text-gray-400">...</span>`;
          const isCur = p === memberDirectoryPage;
          return `<button type="button" onclick="setMemberDirectoryPage(${p})" class="min-w-[32px] h-8 px-2 text-xs font-bold rounded-lg border transition ${isCur ? 'bg-navy text-white border-navy shadow-xs' : 'bg-white text-gray-700 border-stone-300 hover:bg-navy-subtle hover:text-navy'}">${p}</button>`;
        }).join('');
      };

      const paginationHtml = totalPages > 1 ? `
        <div class="mt-3 flex flex-wrap items-center justify-between gap-2 p-2.5 bg-[#FAF7F3] border border-[#EAE4DC] rounded-xl text-xs">
          <div class="text-gray-600 font-medium">
            दाखवत आहे: <strong class="text-navy">${startIdx + 1} ते ${endIdx}</strong> / एकूण <strong>${filtered.length}</strong> नावे (पान <strong>${memberDirectoryPage} / ${totalPages}</strong>)
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" onclick="setMemberDirectoryPage(${memberDirectoryPage - 1})" ${memberDirectoryPage <= 1 ? 'disabled' : ''}
              class="px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-gray-700 hover:bg-stone-100 disabled:opacity-40 disabled:cursor-not-allowed transition">
              ← मागील
            </button>
            ${buildPageButtons()}
            <button type="button" onclick="setMemberDirectoryPage(${memberDirectoryPage + 1})" ${memberDirectoryPage >= totalPages ? 'disabled' : ''}
              class="px-3 py-1.5 text-xs font-semibold rounded-lg border border-navy bg-navy text-white hover:bg-navy-light disabled:opacity-40 disabled:cursor-not-allowed transition">
              पुढील →
            </button>
          </div>
        </div>
      ` : '';

      return `
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 mb-2">
          <span>एकूण समाजातील नोंदणीकृत कुटुंबे: <strong>${all.length}</strong> ${filtered.length > MEMBER_DIRECTORY_PAGE_SIZE ? `• दाखवत आहे: <strong class="text-navy">${startIdx + 1}–${endIdx}</strong>` : ''}</span>
          <strong class="text-navy">${filtered.length} कुटुंबे • एकूण ${totalPersons} व्यक्ती</strong>
        </div>
        <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
        <div class="overflow-x-auto bg-white border border-stone-200 rounded-xl">
          <table class="w-full text-left border-collapse">
            <thead class="bg-stone-100 border-b border-stone-300 text-xs font-bold text-gray-700">
              <tr>
                <th class="py-2.5 px-3 text-center border-r border-stone-200 whitespace-nowrap">Sr. No.</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Name</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Relation</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Gender</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Marital Status</th>
                <th class="py-2.5 px-3 text-center whitespace-nowrap">Age</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Education</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Contact No.</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Area</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Address</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Taluka</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Gav</th>
                <th class="py-2.5 px-3 whitespace-nowrap">Occupation</th>
                ${isMemberRole() ? '<th class="py-2.5 px-3 text-center whitespace-nowrap border-l border-stone-200">Action</th>' : ''}
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        ${paginationHtml}
      `;
    }

    function renderMemberDirectory() {
      const all = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
      const areas = [...new Set(all.map(p => String(p.area || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'mr'));
      return `<section class="rounded-xl border border-amber-200 bg-amber-50/50 p-4 sm:p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-base font-bold text-navy">👥 नोंदणीकृत सदस्य निर्देशिका (Member Directory)</h3>
            <p class="text-xs text-gray-600 mt-1">सर्व सदस्यांची व कुटुंबाची संपूर्ण माहिती टेबल फॉरमॅटमध्ये पहा व परिसरानुसार (Area) फिल्टर करा.</p>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="openPrintOptionsModal('memberDirectory')" class="px-3 py-1 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-full hover:bg-navy hover:text-white transition">🖨️ निर्देशिका प्रिंट</button>
            <span class="px-3 py-1 rounded-full bg-navy text-white text-xs font-bold">${all.length} सदस्य</span>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input type="search" value="${esc(memberDirectoryQuery)}" oninput="setMemberDirectoryQuery(this.value)" placeholder="नाव, मोबाईल, गाव किंवा कुटुंब सदस्य शोधा..." class="sm:col-span-2 w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white" />
          <select onchange="setMemberDirectoryFilter('area', this.value)" class="w-full px-3 py-2 text-xs font-semibold border border-stone-300 rounded-lg bg-white">
            <option value="ALL">सर्व परिसर (All Areas)</option>
            ${areas.map(a => `<option value="${esc(a)}" ${memberDirectoryArea === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
          </select>
        </div>
        <div id="member-directory-results">${renderMemberDirectoryResults()}</div>
      </section>`;
    }

    // ==================== PAGE 1: MEMBER DIRECTORY (सदस्य निर्देशिका) ====================
    function renderPage1MemberDirectory() {
      const all = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
      const totalFamilyMembers = all.reduce((sum, p) => sum + 1 + (Array.isArray(p.familyMembers) ? p.familyMembers.length : 0), 0);

      return `
        <div class="space-y-6">
          <div class="heritage-hero-bg rounded-xl p-4 sm:p-5 text-white relative overflow-hidden shadow-md border border-gold/40">
            <svg class="absolute bottom-0 right-0 w-72 h-20 opacity-15 pointer-events-none" viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0,100 L0,65 L35,65 L35,78 L65,78 L65,50 L110,50 L110,72 L150,72 L150,42 L205,42 L205,70 L255,70 L255,55 L310,55 L310,78 L360,78 L360,100 Z" fill="#FDE68A"/>
            </svg>
            <div class="relative z-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div class="flex items-center gap-3.5">
                <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-white/95 p-0.5 border-2 border-gold-light shadow-md shrink-0">
                  <img src="${OFFICIAL_LOGO_URL}" alt="अधिकृत लोगो" class="w-full h-full object-contain rounded-full" />
                </div>
                <div>
                  <h2 class="text-lg sm:text-xl font-bold text-white">Sindhudurg Mitra Mandal Trust — सदस्य निर्देशिका</h2>
                  <p class="text-[11px] text-amber-200 font-semibold mt-0.5">Trust Reg. No.: GUJ/23664/AHMEDABAD • Society Reg. No.: F/23245/Ahmedabad (Dt. 30/10/2026)</p>
                  <p class="text-xs text-white/90 mt-0.5">नोंदणीकृत कुटुंबे: <strong>${all.length}</strong> • एकूण सदस्य संख्या: <strong>${totalFamilyMembers}</strong> • सर्व सदस्यांची माहिती येथे पहा</p>
                </div>
              </div>
              <div class="flex flex-wrap gap-2 self-start sm:self-auto">
                <button type="button" onclick="exportSingleModuleExcel('memberDirectory')" class="px-3.5 py-2 text-xs font-bold text-white bg-emerald-600 border border-emerald-400 rounded-md hover:bg-emerald-700 shadow-xs transition">
                  📊 Excel डाउनलोड
                </button>
                <button type="button" onclick="openPrintOptionsModal('memberDirectory')" class="px-3.5 py-2 text-xs font-bold text-navy bg-amber-100 border border-gold-light rounded-md hover:bg-white shadow-xs transition">
                  🖨️ प्रिंट / सर्व Excel
                </button>
              </div>
            </div>
          </div>

          ${renderMemberVerificationPanel()}

          ${renderMemberDirectory()}

          <!-- QUICK JUMP ACTIONS -->
          <section class="rounded border border-gray-200 p-4 sm:p-5 bg-gray-50">
            <h3 class="text-sm font-bold text-gray-800 mb-3">इतर विभागांवर थेट जा (Quick Navigation)</h3>
            <div class="flex flex-wrap gap-2">
              ${isAdminRole() ? `<button type="button" onclick="goToPage(2)" class="px-3 py-2 text-xs font-medium bg-white border border-gray-300 rounded hover:border-navy hover:text-navy">२. कमिटी रचना</button>` : ''}
              <button type="button" onclick="goToPage(3)" class="px-3 py-2 text-xs font-medium bg-white border border-gray-300 rounded hover:border-navy hover:text-navy">📝 नोंदणी व यादी (वर्गणी / देणगी / विद्यार्थी)</button>
              ${isKhajindarOrAdmin() ? `<button type="button" onclick="goToPage(4)" class="px-3 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">💰 अंदाजपत्रक व हिशेब</button>` : ''}
              ${!isKhajindarRole() ? `<button type="button" onclick="goToPage(5)" class="px-3 py-2 text-xs font-medium bg-white border border-gray-300 rounded hover:border-navy hover:text-navy">📷 लाणी QR स्कॅनर</button>` : ''}
              ${isKhajindarRole() ? `<button type="button" onclick="goToPage(6)" class="px-3 py-2 text-xs font-medium bg-white border border-gray-300 rounded hover:border-navy hover:text-navy">📊 ट्रस्ट ऑडिट व प्रशासन</button>` : isKaryakartaRole() ? `<button type="button" onclick="goToPage(6)" class="px-3 py-2 text-xs font-medium bg-white border border-gray-300 rounded hover:border-navy hover:text-navy">📜 सभा व ठराव (MOM)</button>` : ''}
            </div>
          </section>
        </div>
      `;
    }

    // ==================== ORGANISATION TREE (संघटनात्मक वृक्ष) ====================
    function getOrgLeadership() {
      const def = getDefaultState().orgLeadership;
      const cur = (state && state.orgLeadership) || {};
      const out = { ...def };
      Object.keys(def).forEach(k => {
        const v = cur[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          out[k] = v;
        }
      });
      return out;
    }

    function updateOrgLeadership(field, val) {
      if (!state.orgLeadership) state.orgLeadership = getDefaultState().orgLeadership;
      state.orgLeadership[field] = val;
      saveState();
      // Live refresh only the org tree container so input focus is preserved
      const treeBox = document.getElementById('live-org-tree-container');
      if (treeBox) {
        treeBox.innerHTML = buildOrgTreeHTML();
      }
    }

    function buildOrgTreeHTML() {
      const org = getOrgLeadership();

      const execNodes = [
        { role: 'उपाध्यक्ष (Vice President)', name: org.vicePresidentName, mobile: org.vicePresidentMobile },
        { role: 'सेक्रेटरी (Secretary)', name: org.secretaryName, mobile: org.secretaryMobile },
        { role: 'सह सेक्रेटरी (Joint Secretary)', name: org.jointSecretaryName, mobile: org.jointSecretaryMobile },
        { role: 'खजानची / खजिनदार (Treasurer)', name: org.treasurerName, mobile: org.treasurerMobile },
        { role: 'सह खजानची (Joint Treasurer)', name: org.jointTreasurerName, mobile: org.jointTreasurerMobile }
      ];

      const commNodesHtml = '';


      return `
        <div class="rounded-lg border border-gray-200 bg-gray-50/60 p-4 sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-4 pb-2.5 border-b border-gray-200">
            <div>
              <h3 class="text-sm sm:text-base font-bold text-navy">संघटनात्मक रचना वृक्ष (Organisation Tree)</h3>
              <p class="text-[11px] text-gray-500">Sindhudurg Mitra Mandal Trust — २० वे वार्षिक स्नेह संमेलन • रविवार, २४ जानेवारी २०२७ • नरोत्तम झवेरी हॉल, पालडी, अहमदाबाद</p>
            </div>
            <div class="flex items-center gap-3 text-[11px] text-gray-600">
              <span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-emerald-500"></span> पूर्ण</span>
              <span class="inline-flex items-center gap-1"><span class="w-2 h-2 rounded-full bg-amber-400"></span> अपूर्ण</span>
            </div>
          </div>

          <div class="flex flex-col items-center">
            <!-- LEVEL 1: PRESIDENT / SAMAJ TOP NODE -->
            <div class="w-full max-w-xs rounded-lg border-2 border-gold-light heritage-hero-bg text-white p-3.5 text-center shadow-md">
              <div class="text-[10px] uppercase tracking-wider text-blue-100 font-semibold">Sindhudurg Mitra Mandal Trust</div>
              <div class="text-xs font-semibold text-amber-200 mt-0.5">अध्यक्ष (President)</div>
              <div class="text-sm sm:text-base font-bold mt-1">${esc(org.presidentName || 'नाव प्रविष्ट करा')}</div>
              ${org.presidentMobile ? `<div class="text-[11px] text-blue-100 mt-0.5">${esc(org.presidentMobile)}</div>` : ''}
            </div>

            <!-- Vertical Connector L1 -> L2 -->
            <div class="w-0.5 h-5 sm:h-6 bg-navy/40"></div>

            <!-- LEVEL 2: EXECUTIVE TEAM (VP, SECRETARY, JOINT SEC, TREASURER, JOINT TREASURER) -->
            <div class="w-full max-w-5xl relative">
              <!-- Horizontal Connector Bar (Desktop/Tablet) -->
              <div class="hidden sm:block absolute top-0 left-[10%] right-[10%] h-0.5 bg-navy/35"></div>
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                ${execNodes.map(n => `
                  <div class="flex flex-col items-center">
                    <div class="hidden sm:block w-0.5 h-4 bg-navy/35"></div>
                    <div class="w-full rounded-md border border-navy/30 bg-white p-3 text-center shadow-xs">
                      <div class="text-[11px] font-bold text-navy">${n.role}</div>
                      <div class="text-sm font-bold text-gray-900 mt-0.5">${esc(n.name || '—')}</div>
                      ${n.mobile ? `<div class="text-[11px] text-gray-500 mt-0.5">${esc(n.mobile)}</div>` : ''}
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>


          </div>
        </div>
      `;
    }

    // ==================== PAGE 2: COMMITTEES ====================
        let coreLeadershipEditOpen = false;
    function toggleCoreLeadershipEdit() {
      coreLeadershipEditOpen = !coreLeadershipEditOpen;
      renderAll();
    }

    function renderPage2Committees() {
      const org = getOrgLeadership();
      const execSummary = [
        org.vicePresidentName,
        org.secretaryName,
        org.jointSecretaryName,
        org.treasurerName,
        org.jointTreasurerName
      ].filter(Boolean).join(' • ');

      return `
        <div class="space-y-6">
          <div class="mod-page-header">
            <div class="flex items-center gap-3">
              <span class="mod-icon-badge">🏛️</span>
              <div>
                <h2 class="text-lg sm:text-xl font-bold text-navy">२. कमिटी रचना व संघटनात्मक वृक्ष</h2>
                <p class="text-xs text-gray-500 mt-0.5">मुख्य कार्यकारिणी तपशील पाहण्यासाठी किंवा एडिट करण्यासाठी <strong>Edit</strong> बटणावर क्लिक करा.</p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" onclick="openPrintOptionsModal('committees')" class="px-3.5 py-2 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-full hover:bg-navy hover:text-white transition">🖨️ कमिटी प्रिंट</button>
              <button type="button" onclick="toggleCoreLeadershipEdit()"
              class="px-4 py-2 text-xs font-semibold rounded-full border transition ${
                coreLeadershipEditOpen
                  ? 'bg-white text-gray-700 border-stone-300 hover:bg-stone-100'
                  : 'bg-navy text-white border-navy hover:bg-navy-light shadow-xs'
              }">
              ${coreLeadershipEditOpen ? '✕ बंद करा (Done)' : '✏️ Edit मुख्य कार्यकारिणी'}
            </button>
            </div>
          </div>

          <!-- LIVE VISUAL ORGANISATION TREE -->
          <div id="live-org-tree-container">
            ${buildOrgTreeHTML()}
          </div>

          <!-- CORE LEADERSHIP (HIDDEN BY DEFAULT UNTIL EDIT BUTTON CLICKED) -->
          ${coreLeadershipEditOpen ? `
          <div class="rounded border border-gray-200 p-4 sm:p-5 bg-gray-50 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-sm font-bold text-navy">मुख्य कार्यकारिणी तपशील (Core Leadership — Edit)</h3>
              <span class="text-[11px] text-gray-500">${esc(execSummary)}</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div class="p-2.5 rounded bg-white border border-gray-200 space-y-1.5">
                <div class="font-bold text-navy">अध्यक्ष (President)</div>
                <input type="text" placeholder="अध्यक्षांचे नाव" value="${esc(org.presidentName)}"
                  oninput="updateOrgLeadership('presidentName', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
                <input type="tel" placeholder="मोबाईल क्र." value="${esc(org.presidentMobile)}"
                  oninput="updateOrgLeadership('presidentMobile', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
              </div>

              <div class="p-2.5 rounded bg-white border border-gray-200 space-y-1.5">
                <div class="font-bold text-navy">उपाध्यक्ष (Vice President)</div>
                <input type="text" placeholder="उपाध्यक्षांचे नाव" value="${esc(org.vicePresidentName)}"
                  oninput="updateOrgLeadership('vicePresidentName', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
                <input type="tel" placeholder="मोबाईल क्र." value="${esc(org.vicePresidentMobile)}"
                  oninput="updateOrgLeadership('vicePresidentMobile', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
              </div>

              <div class="p-2.5 rounded bg-white border border-gray-200 space-y-1.5">
                <div class="font-bold text-navy">सेक्रेटरी (Secretary)</div>
                <input type="text" placeholder="सेक्रेटरींचे नाव" value="${esc(org.secretaryName)}"
                  oninput="updateOrgLeadership('secretaryName', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
                <input type="tel" placeholder="मोबाईल क्र." value="${esc(org.secretaryMobile)}"
                  oninput="updateOrgLeadership('secretaryMobile', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
              </div>

              <div class="p-2.5 rounded bg-white border border-gray-200 space-y-1.5">
                <div class="font-bold text-navy">सह सेक्रेटरी (Joint Secretary)</div>
                <input type="text" placeholder="सह सेक्रेटरींचे नाव" value="${esc(org.jointSecretaryName || '')}"
                  oninput="updateOrgLeadership('jointSecretaryName', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
                <input type="tel" placeholder="मोबाईल क्र." value="${esc(org.jointSecretaryMobile || '')}"
                  oninput="updateOrgLeadership('jointSecretaryMobile', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
              </div>

              <div class="p-2.5 rounded bg-white border border-gray-200 space-y-1.5">
                <div class="font-bold text-navy">खजानची / खजिनदार (Treasurer)</div>
                <input type="text" placeholder="खजिनदारांचे नाव" value="${esc(org.treasurerName)}"
                  oninput="updateOrgLeadership('treasurerName', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
                <input type="tel" placeholder="मोबाईल क्र." value="${esc(org.treasurerMobile)}"
                  oninput="updateOrgLeadership('treasurerMobile', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
              </div>

              <div class="p-2.5 rounded bg-white border border-gray-200 space-y-1.5">
                <div class="font-bold text-navy">सह खजानची (Joint Treasurer)</div>
                <input type="text" placeholder="सह खजिनदारांचे नाव" value="${esc(org.jointTreasurerName || '')}"
                  oninput="updateOrgLeadership('jointTreasurerName', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
                <input type="tel" placeholder="मोबाईल क्र." value="${esc(org.jointTreasurerMobile || '')}"
                  oninput="updateOrgLeadership('jointTreasurerMobile', this.value)"
                  class="w-full px-2.5 py-1.5 text-xs border border-gray-300 rounded focus:outline-none focus:border-navy" />
              </div>
            </div>
          </div>
          ` : ''}

          <!-- ADMIN KARYAKARTA APPROVAL & DIRECTORY -->
          ${isAdminRole() ? (() => {
            const kList = Array.isArray(state.karyakartas) ? state.karyakartas : [];
            const pendingList = kList.filter(k => k.status !== 'approved');
            const approvedList = kList.filter(k => k.status === 'approved');

            const pendingHtml = pendingList.length === 0 ? '' : `
              <div class="p-3 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
                <div class="text-xs font-bold text-amber-900">⏳ प्रलंबित कार्यकर्ता Sign Up अर्ज (Pending Approval — ${pendingList.length})</div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  ${pendingList.map(k => `
                    <div class="flex items-center justify-between gap-2 p-2.5 rounded bg-white border border-amber-200 text-xs">
                      <div class="min-w-0">
                        <div class="font-bold text-navy truncate">${esc(k.name)}</div>
                        <div class="text-[11px] text-gray-600">📱 ${esc(k.mobile || '-')}</div>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        <button type="button" onclick="openEditKaryakartaModal('${esc(k.id)}')"
                          class="px-2 py-1 text-[11px] font-semibold text-navy bg-navy-subtle border border-navy/25 rounded hover:bg-navy hover:text-white">
                          ✏️
                        </button>
                        <button type="button" onclick="approveKaryakartaAccount('${esc(k.id)}')"
                          class="px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 rounded hover:bg-emerald-700">
                          ✔ Approve
                        </button>
                        <button type="button" onclick="rejectOrDeleteKaryakartaAccount('${k.id}')"
                          class="px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100">
                          ✕
                        </button>
                      </div>
                    </div>
                  `).join('')}
                </div>
              </div>
            `;

            const rowsHtml = !regListExpanded.karyakartas
              ? ''
              : (approvedList.length === 0
                  ? `<p class="text-xs text-gray-500">अद्याप कोणतेही मंजूर कार्यकर्ता खाते नाही.</p>`
                  : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      ${approvedList.map((k, idx) => `
                        <div class="flex items-center justify-between gap-2 p-2.5 rounded bg-white border border-gray-200 text-xs">
                          <div class="min-w-0">
                            <div class="font-bold text-navy truncate">${idx + 1}. ${esc(k.name)} <span class="text-[10px] text-emerald-700 font-semibold">(✔ Active)</span></div>
                            <div class="text-[11px] text-gray-500 truncate">
                              ${k.area ? esc(k.area) + ' • ' : ''}📱 ${esc(k.mobile || '-')}
                            </div>
                          </div>
                          <div class="flex items-center gap-1 shrink-0">
                            <button type="button" onclick="openEditKaryakartaModal('${esc(k.id)}')" title="नाव, एरिया, मोबाईल संपादित करा (Edit)" class="px-2 py-1 text-[11px] font-semibold text-navy bg-navy-subtle border border-navy/25 rounded hover:bg-navy hover:text-white transition">
                              ✏️ Edit
                            </button>
                            <button type="button" onclick="deleteKaryakartaEntry('${esc(k.id)}')" title="कार्यकर्ता खाते काढा (Delete)" class="px-2 py-1 text-[11px] text-red-600 border border-red-200 rounded hover:bg-red-50">
                              🗑️
                            </button>
                          </div>
                        </div>
                      `).join('')}
                    </div>`);

            return `
              <div class="rounded border border-navy/25 p-4 sm:p-5 bg-navy-subtle/40 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 class="text-sm font-bold text-navy">👤 कार्यकर्ता खाते मंजुरी व यादी (Admin Approval)</h3>
                    <p class="text-[11px] text-gray-600">Sign Up केलेले कार्यकर्ते Approve केल्यावरच Active राहतील आणि लॉगिन करू शकतील.</p>
                  </div>
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white border border-navy/20 text-navy">
                    मंजूर: ${approvedList.length} • प्रलंबित: ${pendingList.length}
                  </span>
                </div>

                ${pendingHtml}

                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  <input id="admin-krk-name" type="text" placeholder="कार्यकर्त्याचे पूर्ण नाव *"
                    onkeydown="if(event.key==='Enter') addAdminKaryakarta()"
                    class="px-3 py-2 text-xs bg-white border border-gray-300 rounded focus:outline-none focus:border-navy" />
                  <input id="admin-krk-area" type="text" placeholder="विभाग / क्षेत्र (उदा. पालडी)"
                    onkeydown="if(event.key==='Enter') addAdminKaryakarta()"
                    class="px-3 py-2 text-xs bg-white border border-gray-300 rounded focus:outline-none focus:border-navy" />
                  <input id="admin-krk-mobile" type="tel" placeholder="१० अंकी मोबाईल क्रमांक *"
                    onkeydown="if(event.key==='Enter') addAdminKaryakarta()"
                    class="px-3 py-2 text-xs bg-white border border-gray-300 rounded focus:outline-none focus:border-navy" />
                  <button type="button" onclick="addAdminKaryakarta()" title="नवीन कार्यकर्ता जोडा (Add Karyakarta)"
                    class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">
                    ➕ थेट कार्यकर्ता जोडा
                  </button>
                </div>

                ${renderShowListButton('karyakartas', approvedList.length, 'मंजूर कार्यकर्ता यादी पहा (Show List)')}
                ${rowsHtml}
              </div>
            `;
          })() : ''}

          <!-- TRUST & SOCIETY REGISTRATION CERTIFICATE DETAILS -->
          ${(() => {
            const td = (state && state.trustDetails) || {};
            return `
              <div class="rounded-xl border border-stone-200 bg-[#FAF7F3] p-4 sm:p-5 space-y-2.5 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-200">
                  <div>
                    <h3 class="text-sm font-bold text-navy">सार्वजनिक ट्रस्ट व सोसायटी नोंदणी तपशील (Trust & Society Registration Details)</h3>
                    <p class="text-[11px] text-gray-500">${esc(td.authority || 'નાયબ ચેરિટી કમિશનર, અમદાવાદ પ્રદેશ, અમદાવાદ')}</p>
                  </div>
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white border border-stone-300 text-navy">
                    दाखला क्र.: ${esc(td.certificateNo || '70526')} • दिनांक: ${esc(td.issueDate || '30/10/2026')}
                  </span>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <div class="p-2.5 rounded-lg bg-white border border-stone-200">
                    <span class="text-[10px] text-gray-500 block">ट्रस्ट / संस्थेचे नाव (English)</span>
                    <span class="font-bold text-navy">${esc('Sindhudurg Mitra Mandal Trust')}</span>
                  </div>
                  <div class="p-2.5 rounded-lg bg-white border border-stone-200">
                    <span class="text-[10px] text-gray-500 block">ट्रस्ट नोंदणी क्रमांक (Trust Reg. No.)</span>
                    <span class="font-bold text-gray-900">${esc('GUJ/23664/AHMEDABAD')}</span>
                  </div>
                  <div class="p-2.5 rounded-lg bg-white border border-stone-200">
                    <span class="text-[10px] text-gray-500 block">सोसायटी नोंदणी क्रमांक (Society Reg. No.)</span>
                    <span class="font-bold text-gray-900">${esc('F/23245/Ahmedabad')}</span>
                  </div>
                  <div class="p-2.5 rounded-lg bg-white border border-stone-200">
                    <span class="text-[10px] text-gray-500 block">नोंदणी तारीख (Registration Date)</span>
                    <span class="font-bold text-gray-900">${esc('30/10/2026')}</span>
                  </div>
                  <div class="sm:col-span-2 lg:col-span-4 p-2.5 rounded-lg bg-white border border-stone-200">
                    <span class="text-[10px] text-gray-500 block">ज्यांना दाखला दिला त्यांचे नाव व खाते</span>
                    <span class="font-semibold text-gray-900">${esc(td.applicantName || 'સંતોષ વિશ્વાસ ગાવડે')} • खाते: ${esc(td.regionAccount || 'અમદાવાદ')} • दाखला क्र.: ${esc(td.certificateNo || '70526')}</span>
                  </div>
                </div>
              </div>
            `;
          })()}

          ${renderAdminCommitteeContactsSection()}
        </div>
      `;
    }

    function renderAdminCommitteeContactsSection() {
      if (!Array.isArray(state.committeeContacts)) state.committeeContacts = [];
      const list = state.committeeContacts;
      const typeLabels = {
        cultural: '🎭 सांस्कृतिक कार्यक्रम समिती',
        students: '🎓 विद्यार्थी गुणगौरव समिती',
        seniors: '🙏 वरिष्ठ नागरिक सत्कार समिती',
        general: '🏛️ इतर समिती'
      };
      const canManage = isAdminRole();

      return `
        <div class="rounded-xl border border-navy/25 p-4 sm:p-5 bg-navy-subtle/35 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-navy">📋 समिती जबाबदार कार्यकर्ता व मोबाईल नंबर (Committee Contacts)</h3>
              <p class="text-[11px] text-gray-600">अध्यक्ष (Admin) येथे कमिटीनुसार कार्यकर्त्याचे नाव व मोबाईल नंबर नोंदवू शकतात. सांस्कृतिक फॉर्म भरल्यावर या नंबरवर थेट WhatsApp मेसेज जाईल.</p>
            </div>
            <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white border border-navy/20 text-navy">एकूण: ${list.length}</span>
          </div>

          ${canManage ? `
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <select id="cc-type" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
              <option value="cultural">🎭 सांस्कृतिक कार्यक्रम समिती</option>
              <option value="students">🎓 विद्यार्थी गुणगौरव समिती</option>
              <option value="seniors">🙏 वरिष्ठ नागरिक सत्कार समिती</option>
              <option value="general">🏛️ इतर समिती</option>
            </select>
            <input id="cc-member-name" type="text" placeholder="कार्यकर्त्याचे पूर्ण नाव *"
              onkeydown="if(event.key==='Enter') addCommitteeContact()"
              class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
            <input id="cc-mobile" type="tel" placeholder="१० अंकी मोबाईल नंबर *"
              onkeydown="if(event.key==='Enter') addCommitteeContact()"
              class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
            <button type="button" onclick="addCommitteeContact()"
              class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">
              + कमिटीत जोडा
            </button>
          </div>
          ` : `<div class="text-[11px] text-amber-800 font-medium">🔒 कमिटी जबाबदार कार्यकर्ता जोडणे / काढणे हे अधिकार फक्त अध्यक्षांकडे (Admin) आहेत.</div>`}

          ${list.length === 0
            ? `<div class="text-xs text-gray-500 py-2">अद्याप कोणतेही कमिटी जबाबदार कार्यकर्ता नोंदवलेले नाहीत.</div>`
            : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                ${list.map((c, idx) => `
                  <div class="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-gray-200 text-xs">
                    <div class="min-w-0">
                      <div class="text-[11px] font-semibold text-bhagwa-dark">${esc(typeLabels[c.committeeType] || c.committeeName || 'समिती')}</div>
                      <div class="font-bold text-navy truncate">${idx + 1}. ${esc(c.memberName)}</div>
                      <div class="text-[11px] text-gray-600">📱 ${esc(c.mobile)}</div>
                    </div>
                    ${canManage
                      ? `<button type="button" onclick="deleteCommitteeContact('${c.id}')" class="px-2 py-1 text-[11px] text-red-600 border border-red-200 rounded hover:bg-red-50 shrink-0">🗑️ काढा</button>`
                      : ''
                    }
                  </div>
                `).join('')}
              </div>`
          }
        </div>
      `;
    }

    function addCommitteeContact() {
      if (!isAdminRole()) {
        showToast('फक्त अध्यक्ष (Admin) कमिटी सदस्य नोंदवू शकतात.', true);
        return;
      }
      const committeeType = document.getElementById('cc-type')?.value || 'cultural';
      const memberName = requireInput('cc-member-name', 'कार्यकर्त्याचे नाव');
      if (!memberName) return;
      const rawMob = (document.getElementById('cc-mobile')?.value || '').trim();
      const mob10 = normMobile10(rawMob);
      if (mob10.length !== 10) {
        showToast('कृपया वैध १० अंकी मोबाईल नंबर टाका.', true);
        document.getElementById('cc-mobile')?.focus();
        return;
      }
      if (!Array.isArray(state.committeeContacts)) state.committeeContacts = [];
      const nowTs = Date.now();
      state.committeeContacts.push({
        id: uid('CC'),
        committeeType,
        memberName,
        mobile: mob10,
        createdAt: nowTs,
        updatedAt: nowTs
      });
      saveState();
      renderAll();
      showToast(`✔ ${memberName} यांची कमिटीत नोंद झाली!`);
    }

    function deleteCommitteeContact(id) {
      if (!isAdminRole()) {
        showToast('फक्त अध्यक्ष (Admin) कमिटी सदस्य काढू शकतात.', true);
        return;
      }
      openConfirmModal('कमिटी सदस्य काढायचा का?', 'ही नोंद कमिटी यादीतून काढली जाईल.', () => {
        markDeleted(id);
        state.committeeContacts = (state.committeeContacts || []).filter(x => x.id !== id);
        saveState();
        renderAll();
        showToast('कमिटी सदस्य काढला गेला');
      });
    }

    function updateCommittee(id, field, value) {
      const c = state.committees.find(x => x.id === id);
      if (!c) return;
      c[field] = value;
      saveState();
      if (field === 'seniorName' || field === 'youngName') {
        renderAll();
      } else {
        const treeBox = document.getElementById('live-org-tree-container');
        if (treeBox) treeBox.innerHTML = buildOrgTreeHTML();
      }
    }

    function addCustomCommittee() {
      const name = requireInput('new-comm-name', 'कमिटीचे नाव');
      if (!name) return;
      const scope = requireInput('new-comm-scope', 'जबाबदारीची कामे');
      if (!scope) return;

      state.committees.push({
        id: uid('C'),
        name,
        scope,
        seniorName: '',
        seniorMobile: '',
        youngName: '',
        youngMobile: '',
        volunteers: '',
        notes: ''
      });
      saveState();
      renderAll();
      showToast('नवीन कमिटी जोडली गेली');
    }

    function deleteCommittee(id) {
      openConfirmModal('कमिटी काढायची का?', 'ही कमिटी यादीतून कायमची काढली जाईल.', () => {
        markDeleted(id);
        state.committees = state.committees.filter(c => c.id !== id);
        saveState();
        renderAll();
        showToast('कमिटी कायमची काढली गेली');
      });
    }

    // ==================== PAGE 4: REGISTRATIONS & LISTS ====================
    function renderPage4Registrations() {
      const tab = state.regSubTab || 'vargani';
      const laniStats = getLaniStats();
      const donCount = (state.registrations.donations || []).length;
      const activeTab = (tab === 'laniScanner') ? 'vargani' : tab;
      const tabs = [
        { id: 'vargani', label: `वर्गणी (${getVisibleVargani().length})` },
        { id: 'donations', label: `देणगी (${getVisibleDonations().length})` },
        { id: 'regFees', label: `नोंदणी फी (${getVisibleRegFeeAccounts().length})` },
        { id: 'students', label: `विद्यार्थी (${state.registrations.students.length})` },
        { id: 'cultural', label: `सांस्कृतिक (${state.registrations.cultural.length})` },
        { id: 'sweetDonors', label: `स्वीट बॅनर (${state.registrations.sweetDonors.length})` },
        { id: 'seniorCitizens', label: `वरिष्ठ नागरिक (${getAutoAndManualSeniorCitizens().pending.length})` }
      ];

      let contentHtml = '';
      if (activeTab === 'vargani') contentHtml = renderSubTabVargani();
      if (activeTab === 'donations') contentHtml = renderSubTabDonations();
      if (activeTab === 'regFees') contentHtml = renderSubTabRegFees();
      if (activeTab === 'students') contentHtml = renderSubTabStudents();
      if (activeTab === 'cultural') contentHtml = renderSubTabCultural();
      if (activeTab === 'sweetDonors') contentHtml = renderSubTabSweetDonors();
      if (activeTab === 'seniorCitizens') contentHtml = renderSubTabSeniorCitizens();

      return `
        <div class="space-y-5">
          <div class="mod-page-header">
            <div class="flex items-center gap-3">
              <span class="mod-icon-badge">📝</span>
              <div>
                <h2 class="text-lg sm:text-xl font-bold text-navy">३. नोंदणी व यादी (Registrations)</h2>
                <p class="text-xs text-gray-500 mt-0.5">वर्गणी, देणगी, नवीन सदस्य नोंदणी फी व पावती, विद्यार्थी, सांस्कृतिक कार्यक्रम व स्वीट बॅनर</p>
              </div>
            </div>
            <button type="button" onclick="openPrintOptionsModal(state.regSubTab || 'vargani')" class="px-3.5 py-2 text-xs font-semibold text-white bg-navy rounded-full hover:bg-navy-light shadow-xs transition">🖨️ डेटा प्रिंट करा</button>
          </div>

          <!-- REFERENCE-STYLE ROUNDED PILL SUB-TABS -->
          <div class="flex overflow-x-auto no-scrollbar gap-2 py-1">
            ${tabs.map(t => `
              <button type="button" onclick="setRegSubTab('${t.id}')"
                class="shrink-0 whitespace-nowrap px-4 py-2 text-xs sm:text-sm rounded-full transition ${
                  activeTab === t.id
                    ? 'bg-navy text-white font-semibold shadow-sm'
                    : 'bg-[#F5F1EC] text-gray-700 hover:bg-[#EAE3DA] font-medium'
                }">
                ${t.label}
              </button>
            `).join('')}
          </div>

          ${contentHtml}
        </div>
      `;
    }

    function setRegSubTab(tabId) {
      stopLaniCamera();
      state.regSubTab = tabId;
      saveState(false);
      renderAll();
    }

    let regListExpanded = {
      vargani: false,
      donations: false,
      students: false,
      cultural: false,
      sweetDonors: false,
      seniorCitizens: false,
      karyakartas: false,
      memberAccounts: false
    };

    function toggleRegList(key) {
      regListExpanded[key] = !regListExpanded[key];
      renderAll();
    }

    function renderShowListButton(key, count, label = 'यादी पहा (Show List)') {
      const isOpen = !!regListExpanded[key];
      return `
        <div class="flex flex-wrap items-center justify-between gap-2.5 p-3.5 rounded-xl border border-stone-200 bg-stone-50/80">
          <div class="text-xs text-gray-700">
            <strong class="text-navy">नोंदी (${count}):</strong> ${isOpen ? 'यादी उघडलेली आहे.' : 'स्क्रीन स्वच्छ ठेवण्यासाठी यादी लपवलेली आहे.'}
          </div>
          <button type="button" onclick="toggleRegList('${key}')"
            class="px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition ${
              isOpen
                ? 'bg-white text-gray-700 border-stone-300 hover:bg-stone-100'
                : 'bg-navy text-white border-navy hover:bg-navy-light shadow-xs'
            }">
            ${isOpen ? '✕ यादी लपवा (Hide List)' : `📋 ${label} (${count})`}
          </button>
        </div>
      `;
    }

    function updateVarganiLiveTotal() {
      var vEl = document.getElementById('v-amount');
      var epEl = document.getElementById('v-extra-passes');
      var totalEl = document.getElementById('v-live-total');
      var passSummaryEl = document.getElementById('v-live-passes');
      var breakdownEl = document.getElementById('v-live-breakdown');
      var vAmt = vEl ? Math.max(0, Number(vEl.value) || 0) : 0;
      var extraPasses = epEl ? Math.max(0, Math.floor(Number(epEl.value) || 0)) : 0;
      var haldiAmt = extraPasses * EXTRA_HALDI_PASS_RATE;
      var grandTotal = vAmt + haldiAmt;
      if (totalEl) {
        totalEl.textContent = formatINR(grandTotal);
      }
      if (passSummaryEl) {
        passSummaryEl.textContent = extraPasses > 0
          ? `१ समाविष्ट + ${extraPasses} अतिरिक्त (${formatINR(haldiAmt)}) = एकूण ${1 + extraPasses} पास`
          : '१ पास समाविष्ट (Complimentary)';
      }
      if (breakdownEl) {
        breakdownEl.textContent = `सदस्याकडून घ्यायची रक्कम: वर्गणी ${formatINR(vAmt)} + अतिरिक्त पास ${formatINR(haldiAmt)} = ${formatINR(grandTotal)}`;
      }
      refreshUpiPaymentBox('vargani');
    }

    let varganiFormOpen = false;
    let varganiSearchQuery = '';
    function setVarganiSearch(val) {
      varganiSearchQuery = val;
      renderAll();
      const inp = document.getElementById('vargani-search-input');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    }
    function toggleVarganiForm() {
      varganiFormOpen = !varganiFormOpen;
      renderAll();
      if (varganiFormOpen) {
        const el = document.getElementById('v-name');
        if (el) setTimeout(() => el.focus(), 50);
      }
    }

    function renderSubTabVargani() {
      const rows = getVisibleVargani();
      const paidRows = rows.filter(v => v.status === 'Paid');
      const totalVarganiCount = rows.length;
      const paidVarganiCount = paidRows.length;
      const paidAmt = paidRows.reduce((s, v) => s + getVarganiParts(v).totalAmt, 0);
      const pendingAmt = rows.filter(v => v.status !== 'Paid').reduce((s, v) => s + getVarganiParts(v).totalAmt, 0);
      const headcount = rows.reduce((s, v) => s + (Number(v.familyCount) || 0), 0);
      const totalIssuedPasses = rows
        .filter(r => r.status === 'Paid')
        .reduce((sum, r) => sum + getVarganiParts(r).totalPasses, 0);
      const laniClaimed = getLaniStats().claimed;

      // Compact single-line role status bar (no extra 3-box wall!)
      let roleStrip = '';
      if (isKaryakartaRole()) {
        if (!userSession.name) {
          roleStrip = `
            <div class="px-4 py-2.5 rounded-lg border border-amber-200 bg-amber-50/70 text-xs text-amber-900 flex items-center justify-between gap-2">
              <span><strong>कार्यकर्ता मोड:</strong> तुमचे संकलन पाहण्यासाठी नाव सेट करा.</span>
              <button type="button" onclick="openRoleModal()" class="px-3 py-1 font-semibold text-white bg-navy rounded-md">नाव सेट करा</button>
            </div>`;
        } else {
          const ks = getKaryakartaStats(userSession.name);
          roleStrip = `
            <div class="px-4 py-2.5 rounded-lg border border-stone-200 bg-stone-50/80 text-xs flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-gray-700">
                <span class="font-semibold text-navy">कार्यकर्ता: ${esc(userSession.name)}</span>
                <span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-900 border border-indigo-200 font-semibold">📱 UPI: ${formatINR(ks.upiPaid)}</span>
                <span class="px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 font-semibold">💵 Cash: ${formatINR(ks.cashPaid)}</span>
                <span>खजिनदाराकडे जमा: <strong class="text-emerald-700">${formatINR(ks.deposited)}</strong></span>
                <span>देणे बाकी: <strong class="${ks.balanceDue > 0 ? 'text-red-700' : 'text-emerald-700'}">${ks.balanceDue <= 0 ? '✔ ₹0' : formatINR(ks.balanceDue)}</strong></span>
              </div>
              <button type="button" onclick="openRoleModal()" class="text-navy font-semibold hover:underline">रोल बदला</button>
            </div>`;
        }
      } else {
        roleStrip = buildKaryakartaSummaryHTML();
      }

      const showForm = varganiFormOpen;

      return `
        <div class="space-y-5">
          ${roleStrip}

          <!-- SINGLE CLEAN UNIFIED METRICS BAR -->
          <div class="grid grid-cols-2 lg:grid-cols-4 bg-white rounded-xl border border-stone-200 divide-y lg:divide-y-0 lg:divide-x divide-stone-200 overflow-hidden">
            <div class="p-4">
              <div class="text-xs text-gray-500">एकूण वर्गणी जमा</div>
              <div class="text-xl font-bold text-emerald-700 mt-0.5">${formatINR(paidAmt)}</div>
              <div class="text-[11px] font-semibold text-navy mt-0.5">एकूण ${totalVarganiCount} वर्गणी (भरले: ${paidVarganiCount})</div>
            </div>
            <div class="p-4">
              <div class="text-xs text-gray-500">बाकी रक्कम</div>
              <div class="text-xl font-bold ${pendingAmt > 0 ? 'text-amber-700' : 'text-gray-800'} mt-0.5">${formatINR(pendingAmt)}</div>
            </div>
            <div class="p-4">
              <div class="text-xs text-gray-500">अपेक्षित लोकसंख्या</div>
              <div class="text-xl font-bold text-navy mt-0.5">${headcount} लोक</div>
            </div>
            <div class="p-4 flex items-center justify-between gap-2">
              <div>
                <div class="text-xs text-gray-500">हळदीकुंकू पास</div>
                <div class="text-xl font-bold text-navy mt-0.5">${totalIssuedPasses} <span class="text-xs font-medium text-emerald-700">(✔ ${laniClaimed})</span></div>
              </div>
              <button type="button" onclick="goToPage(5)" class="px-2.5 py-1.5 text-xs font-semibold text-navy bg-navy-subtle border border-gold/40 rounded-lg hover:bg-navy hover:text-white transition">
                QR मॉड्यूल →
              </button>
            </div>
          </div>

          <!-- SAMMELAN HALL COUNTER QUICK LOOKUP (1-SCREEN CHECK) -->
          <div class="p-3.5 sm:p-4 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-xs font-bold text-navy">⚡ संमेलन हॉल Counter Quick Lookup (नाव / मोबाईल / पावती क्र.)</div>
              <span class="text-[11px] text-gray-500">वर्गणी स्थिती + कुटुंब + पास एकाच ठिकाणी पहा</span>
            </div>
            <input id="hall-counter-lookup-input" type="text" value="${esc(window.hallCounterQuery || '')}"
              oninput="window.hallCounterQuery=this.value; renderAll(); const el=document.getElementById('hall-counter-lookup-input'); if(el){el.focus(); el.setSelectionRange(el.value.length, el.value.length);}"
              placeholder="सदस्याचे नाव, १० अंकी मोबाईल किंवा पावती क्र. टाका..."
              class="w-full px-3 py-2 text-xs bg-white border border-indigo-200 rounded-lg" />
            ${(() => {
              const hq = String(window.hallCounterQuery || '').trim().toLowerCase();
              if (!hq) return '';
              const matches = (state.registrations.vargani || []).filter(v =>
                (`${v.name || ''} ${v.mobile || ''} ${v.receiptNo || ''}`).toLowerCase().includes(hq)
              ).slice(0, 5);
              if (!matches.length) {
                return `<div class="text-xs text-amber-800 font-semibold">⚠ या नावाची/नंबरची वर्गणी नोंद सापडली नाही.</div>`;
              }
              return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">${matches.map(m => {
                const pts = getVarganiParts(m);
                const claimedCnt = Object.keys(m.laniClaims || {}).filter(k => m.laniClaims[k] && m.laniClaims[k].claimed).length;
                const isPd = m.status === 'Paid';
                return `<div class="p-2.5 rounded-lg bg-white border ${isPd ? 'border-emerald-200' : 'border-amber-300'} flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div class="font-bold text-navy">${esc(m.name)} <span class="font-mono text-[11px] text-gray-500">(${esc(m.receiptNo || '-')})</span></div>
                    <div class="text-[11px] text-gray-600">📱 ${esc(m.mobile || '-')} • 👨‍👩‍👧‍👦 ${m.familyCount} व्यक्ती • 🎟️ ${pts.totalPasses} पास (लाणी: ${claimedCnt}/${pts.totalPasses})</div>
                  </div>
                  <div class="flex flex-col items-end gap-1 shrink-0">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isPd ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}">${isPd ? '✔ भरले' : '⏳ बाकी'}</span>
                    ${isPd ? `<button type="button" onclick="openHaldiPassModal('${m.id}')" class="px-2 py-0.5 text-[11px] font-semibold text-white bg-navy rounded">पास पहा</button>` : ''}
                  </div>
                </div>`;
              }).join('')}</div>`;
            })()}
          </div>

          <!-- CLEAN ACTION HEADER FOR FORM & LIST -->
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
              <h3 class="text-sm font-bold text-gray-800 whitespace-nowrap">वर्गणी यादी (${rows.length})</h3>
              <input id="vargani-search-input" type="text" value="${esc(varganiSearchQuery)}" oninput="setVarganiSearch(this.value)"
                placeholder="नाव, मोबाईल किंवा पावती क्र. शोधा..."
                class="flex-1 min-w-[160px] max-w-xs px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-lg" />
              <div class="flex items-center gap-1 text-[11px]">
                <button type="button" onclick="window.varganiStatusFilter='ALL'; renderAll();" class="px-2.5 py-1 rounded-full font-semibold border ${(window.varganiStatusFilter || 'ALL') === 'ALL' ? 'bg-navy text-white border-navy' : 'bg-white text-gray-700 border-stone-300'}">सर्व (${rows.length})</button>
                <button type="button" onclick="window.varganiStatusFilter='Paid'; renderAll();" class="px-2.5 py-1 rounded-full font-semibold border ${window.varganiStatusFilter === 'Paid' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-emerald-800 border-emerald-200'}">✔ भरले (${paidVarganiCount})</button>
                <button type="button" onclick="window.varganiStatusFilter='Pending'; regListExpanded.vargani=true; renderAll();" class="px-2.5 py-1 rounded-full font-semibold border ${window.varganiStatusFilter === 'Pending' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-800 border-amber-300'}">⏳ बाकी (${rows.length - paidVarganiCount})</button>
              </div>
            </div>
            <button type="button" onclick="toggleVarganiForm()"
              class="px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg shadow-xs transition ${
                showForm
                  ? 'bg-stone-100 text-gray-700 border border-stone-300 hover:bg-stone-200'
                  : 'bg-navy text-white hover:bg-navy-light'
              }">
              ${showForm ? '✕ फॉर्म बंद करा' : '+ नवीन वर्गणी नोंदवा'}
            </button>
          </div>

          <!-- COLLAPSIBLE, SPACIOUS VARGANI FORM -->
          ${showForm ? `
          <div class="p-5 rounded-xl border border-gold/35 bg-[#FFFDF9] space-y-4 shadow-xs">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-200">
              <div>
                <div class="text-sm font-bold text-navy">नवीन वर्गणी नोंद</div>
                <div class="text-[11px] text-gray-500 mt-0.5">₹५०० वर्गणीत १ हळदीकुंकू पास समाविष्ट • अतिरिक्त पास ₹५०/पास</div>
              </div>
              <div class="flex items-center gap-2">
                <span id="v-live-passes" class="text-[11px] font-medium text-navy bg-navy-subtle px-2.5 py-1 rounded-full">१ पास समाविष्ट</span>
                <span class="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                  सदस्याकडून घ्यायची एकूण रक्कम: <span id="v-live-total">₹500</span>
                </span>
              </div>
            </div>
            <div id="v-live-breakdown" class="px-3.5 py-2 rounded-lg bg-emerald-50/80 border border-emerald-200/80 text-xs font-semibold text-emerald-900">
              सदस्याकडून घ्यायची रक्कम: वर्गणी ₹500 + अतिरिक्त पास ₹0 = ₹500
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              <div>
                <label class="block text-xs font-medium text-gray-700 mb-1">सदस्याचे पूर्ण नाव *</label>
                <input id="v-name" type="text" placeholder="उदा. राजेश सावंत" onkeydown="if(event.key==='Enter') addVargani()" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-medium text-gray-700 mb-1">मोबाईल क्रमांक (WhatsApp)</label>
                <input id="v-mobile" type="tel" placeholder="१० अंकी नंबर" onkeydown="if(event.key==='Enter') addVargani()" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-medium text-gray-700 mb-1">कुटुंबातील व्यक्ती</label>
                <input id="v-family" type="number" value="2" min="1" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>

              <div>
                <label class="block text-xs font-medium text-gray-700 mb-1">वर्गणी रक्कम (₹)</label>
                <input id="v-amount" type="number" value="500" min="0" oninput="updateVarganiLiveTotal()" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-medium text-gray-700 mb-1">अतिरिक्त हळदीकुंकू पास (₹५०)</label>
                <input id="v-extra-passes" type="number" value="0" min="0" step="1" oninput="updateVarganiLiveTotal()" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block text-xs font-medium text-gray-700 mb-1">माध्यम</label>
                  <select id="v-mode" onchange="refreshUpiPaymentBox('vargani')" class="w-full px-2.5 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                    <option value="UPI">UPI</option>
                    <option value="Cash">रोख</option>
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-700 mb-1">स्थिती</label>
                  <select id="v-status" class="w-full px-2.5 py-2 text-sm bg-white border border-stone-300 rounded-lg">
                    <option value="Paid">भरले</option>
                    <option value="Pending">बाकी</option>
                  </select>
                </div>
              </div>

              <div>
                <label class="block text-xs font-medium text-gray-700 mb-1">स्वीकारणारे (Receiver) *</label>
                <input id="v-receiver" type="text" value="${isKaryakartaRole() ? esc(userSession.name) : ''}" ${isKaryakartaRole() && userSession.name ? 'readonly' : ''} placeholder="पावती देणाऱ्याचे नाव" onkeydown="if(event.key==='Enter') addVargani()" class="w-full px-3 py-2 text-sm ${isKaryakartaRole() && userSession.name ? 'bg-stone-100 text-gray-600' : 'bg-white'} border border-stone-300 rounded-lg" />
              </div>
              <div>
                <label class="block text-xs font-medium text-gray-700 mb-1">पावती क्र. (पर्यायी)</label>
                <input id="v-receipt" type="text" placeholder="रिकामे सोडल्यास Auto" onkeydown="if(event.key==='Enter') addVargani()" class="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-lg" />
              </div>
              <div class="flex items-end">
                <button id="btn-add-vargani" type="button" onclick="addVargani()" class="w-full py-2.5 px-4 text-sm font-semibold text-white bg-navy rounded-lg hover:bg-navy-light shadow-xs">
                  सेव्ह करा व पावती काढा
                </button>
              </div>
            </div>

            <!-- UPI QR & Mandatory Receipt Upload Panel -->
            <div id="v-upi-qr-panel" class="p-4 rounded-xl border-2 border-navy/30 bg-navy-subtle/40 flex flex-col sm:flex-row items-center gap-4">
              <div class="bg-white p-2.5 rounded-xl border border-stone-300 shadow-xs text-center shrink-0">
                <img id="v-upi-qr-img" src="${buildUpiPaymentQrDataURL(500, 'Sammelan 2027 Vargani')}" alt="UPI QR Code" class="w-36 h-36 mx-auto object-contain" />
                <div class="text-[11px] font-mono font-bold text-navy mt-1">9033262351@yescred</div>
              </div>
              <div class="flex-1 space-y-2 text-xs w-full">
                <div class="font-bold text-navy text-sm">📱 UPI पेमेंट स्कॅन करा (रक्कम: <span id="v-upi-qr-amt">₹500</span>)</div>
                <p class="text-gray-600">कोणत्याही UPI ॲपने (GPay / PhonePe / Paytm) वरील QR कोड स्कॅन करून पेमेंट करा व खाली पेमेंटची पावती अपलोड करा.</p>
                <div>
                  <label class="block text-xs font-bold text-gray-800 mb-1">UPI पेमेंट पावती अपलोड करा (Receipt Screenshot/Photo) *</label>
                  <input id="v-upi-receipt-file" type="file" accept="image/*" onchange="handlePaymentReceiptFileChange('vargani', this)"
                    class="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-lg" />
                  <div id="v-upi-receipt-preview">
                    ${varganiReceiptUploadData
                      ? `<div class="mt-2 flex items-center gap-2 text-xs text-emerald-700 font-semibold">
                           <img src="${varganiReceiptUploadData}" alt="Uploaded Receipt" class="w-12 h-12 object-cover rounded border border-emerald-300" />
                           <span>✔ पेमेंट पावती जोडली गेली आहे</span>
                         </div>`
                      : `<div class="mt-1 text-[11px] text-red-600 font-semibold">* UPI पेमेंट केल्यानंतर पावतीचा स्क्रीनशॉट/फोटो अपलोड करणे अनिवार्य आहे.</div>`
                    }
                  </div>
                </div>
              </div>
            </div>
          </div>
          ` : ''}

          <!-- CLEAN VARGANI TABLE (TOGGLED BY SHOW LIST BUTTON) -->
          ${renderShowListButton('vargani', rows.length, 'वर्गणी यादी पहा (Show List)')}
          ${regListExpanded.vargani ? `
          <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto bg-white border border-stone-200 rounded-xl">
            <table class="w-full text-left border-collapse text-xs sm:text-sm">
              <thead class="border-b border-stone-200 text-xs">
                <tr>
                  <th class="py-3 px-3.5">#</th>
                  <th class="py-3 px-3.5">सदस्य व पावती</th>
                  <th class="py-3 px-3.5">रक्कम व पास</th>
                  <th class="py-3 px-3.5">स्थिती</th>
                  <th class="py-3 px-3.5 text-right">पावती / WhatsApp</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-stone-100">
                ${(() => {
                  const q = (varganiSearchQuery || '').trim().toLowerCase();
                  const stFilt = window.varganiStatusFilter || 'ALL';
                  const filteredVargani = rows.filter(r => {
                    if (stFilt !== 'ALL' && r.status !== stFilt) return false;
                    if (q && !(`${r.name || ''} ${r.mobile || ''} ${r.receiptNo || ''} ${r.receiverName || ''}`).toLowerCase().includes(q)) return false;
                    return true;
                  });
                  if (filteredVargani.length === 0) {
                    return `<tr><td colspan="5" class="py-10 text-center text-xs text-gray-500">${q ? 'शोधलेल्या नावाची नोंद सापडली नाही.' : "अद्याप कोणतीही वर्गणी नोंदवलेली नाही. वरील <strong>'+ नवीन वर्गणी नोंदवा'</strong> बटणावर क्लिक करा."}</td></tr>`;
                  }
                  return filteredVargani.map((r, i) => {
                      const parts = getVarganiParts(r);
                      const isPaid = r.status === 'Paid';
                      return `
                      <tr class="hover:bg-stone-50/70 transition">
                        <td class="py-3 px-3.5 text-gray-400 text-xs">${i + 1}</td>
                        <td class="py-3 px-3.5">
                          <div class="font-semibold text-gray-900">${esc(r.name)}</div>
                          <div class="text-[11px] text-gray-500 mt-0.5">
                            <span class="font-mono text-navy">${esc(r.receiptNo || '-')}</span>
                            ${r.mobile ? ' • ' + esc(r.mobile) : ''} • ${r.familyCount} व्यक्ती
                          </div>
                        </td>
                        <td class="py-3 px-3.5">
                          <div class="font-bold text-navy">${formatINR(parts.totalAmt)} <span class="text-[11px] font-normal text-gray-500">(${esc(r.mode)})</span></div>
                          <div class="text-[11px] text-gray-500">${parts.totalPasses} हळदीकुंकू पास • ${esc(r.receiverName || '-')}</div>
                        </td>
                        <td class="py-3 px-3.5">
                          <button type="button" onclick="toggleRegField('vargani', '${r.id}', 'status', 'Paid', 'Pending')"
                            class="px-2.5 py-1 text-xs font-semibold rounded-full border ${getStatusBadgeClass(r.status)}">
                            ${isPaid ? 'भरले' : 'बाकी'}
                          </button>
                        </td>
                        <td class="py-3 px-3.5 text-right whitespace-nowrap space-x-1">
                          <button type="button" onclick="openReceiptModal('${r.id}')" class="px-2.5 py-1 text-xs font-semibold text-navy bg-navy-subtle rounded-md hover:bg-navy hover:text-white transition">
                            पावती
                          </button>
                          ${isPaid
                            ? (() => {
                                const cCount = getRecordClaimedCount(r);
                                const allDone = cCount >= parts.totalPasses;
                                return `<button type="button" onclick="openHaldiPassModal('${r.id}')" class="px-2.5 py-1 text-xs font-semibold ${allDone ? 'text-emerald-800 bg-emerald-50 border-emerald-200' : 'text-amber-900 bg-amber-50 border-amber-200'} border rounded-md transition">
                                  ${allDone ? '✔ ' : ''}पास (${cCount}/${parts.totalPasses})
                                </button>`;
                              })()
                            : ''
                          }
                          <button type="button" onclick="sendWhatsAppReceiptAndPass('${r.id}')" class="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700 transition">
                            पावती WA
                          </button>
                          <button type="button" onclick="sendWhatsAppInvitation('${r.id}')" class="px-2.5 py-1 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-700 hover:text-white transition">
                            निमंत्रण WA
                          </button>
                          ${isAdminRole() ? `
                          <button type="button" onclick="openEditVarganiModal('${r.id}')" title="नोंद एडिट करा (Edit)" class="px-2 py-1 text-xs text-gray-600 hover:text-navy">✏️ एडिट</button>
                          <button type="button" onclick="deleteRegItem('vargani', '${r.id}')" class="text-red-600 hover:underline text-xs" title="नोंद काढा (Delete)">🗑️ काढा</button>` : ''}
                        </td>
                      </tr>
                    `;
                    }).join('');
                })()}
              </tbody>
            </table>
          </div>
          ` : ''}
        </div>
      `;
    }

    // ==================== LANI QR SCANNER SUB-TAB & ONE-TIME VERIFICATION ====================
    function playBeep(isSuccess) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = isSuccess ? 'sine' : 'sawtooth';
        osc.frequency.value = isSuccess ? 880 : 240;
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        osc.start();
        osc.stop(ctx.currentTime + (isSuccess ? 0.16 : 0.35));
      } catch (e) {}
    }

    function buildLaniReceivedMessage(record, passIndex, claimInfo) {
      const parts = getVarganiParts(record);
      const passCode = getPassCode(record, passIndex);
      const timeStr = (claimInfo && claimInfo.claimedAt) ? claimInfo.claimedAt : new Date().toLocaleString('mr-IN');

      return [
        `नमस्कार ${record.name} जी,`,
        ``,
        `✔ *हळदीकुंकू व लाणी वितरण पुष्टी (Lani Received)*`,
        `Sindhudurg Mitra Mandal Trust — वार्षिक संमेलन २०२७ मध्ये आपणास हळदीकुंकू कार्यक्रमाची *लाणी यशस्वीरित्या मिळाली आहे*.`,
        ``,
        `• पास क्र.: ${passCode} (${passIndex}/${parts.totalPasses})`,
        `• पावती क्र.: ${record.receiptNo || '-'}`,
        `• वितरण वेळ: ${timeStr}`,
        ``,
        `आपल्या उपस्थितीबद्दल मनःपूर्वक धन्यवाद!`,
        `— महिला व लाणी कमिटी, सिंधुदुर्ग मित्र मंडळ (अहमदाबाद)`
      ].join('\n');
    }

    function sendWhatsAppLaniReceived(varganiId, passIndex) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;
      const claimInfo = getPassClaimInfo(record, passIndex);
      const message = buildLaniReceivedMessage(record, passIndex, claimInfo);
      openDirectWhatsApp(record.mobile, message);
      showToast(record.mobile ? 'थेट मोबाईल नंबरवर लाणी WhatsApp उघडले' : 'लाणी मिळाल्याचा WhatsApp मेसेज उघडला');
    }

    function adminSetLaniStatus(varganiId, passIndex, shouldClaim, refreshPassModal = false) {
      if (!isKhajindarOrAdmin()) {
        showToast('फक्त अध्यक्ष (Admin) किंवा खजिनदार लाणी स्थिती बदलू शकतात', true);
        return;
      }
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;
      if (shouldClaim && record.status !== 'Paid') {
        showToast('पेमेंट बाकी आहे — आधी पेमेंट भरले (Paid) करा', true);
        return;
      }
      if (!record.laniClaims) record.laniClaims = {};
      const key = String(passIndex);
      const passCode = getPassCode(record, passIndex);

      if (shouldClaim) {
        const nowStr = new Date().toLocaleString('mr-IN', {
          day: '2-digit', month: '2-digit', year: 'numeric',
          hour: '2-digit', minute: '2-digit'
        });
        record.laniClaims[key] = {
          claimed: true,
          claimedAt: nowStr,
          passCode,
          editedByAdmin: true
        };
      } else {
        delete record.laniClaims[key];
      }
      record.updatedAt = Date.now();
      saveState();
      renderAll();
      if (refreshPassModal) {
        openHaldiPassModal(varganiId);
      }
      showToast(shouldClaim
        ? `✔ अध्यक्ष बदल: ${record.name} (${passCode}) — लाणी मिळाली म्हणून नोंदवले`
        : `✎ अध्यक्ष बदल: ${record.name} (${passCode}) — लाणी पुन्हा 'बाकी' केली`);
    }

    function adminResetLaniConfirm(varganiId, passIndex, refreshPassModal = false) {
      if (!isKhajindarOrAdmin()) return;
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;
      const passCode = getPassCode(record, passIndex);
      openConfirmModal(
        'लाणी स्थिती बदलायची का? (Admin Edit)',
        `${record.name} यांचा पास (${passCode}) सध्या '✔ लाणी मिळाली' असा आहे. तो बदलून पुन्हा 'लाणी बाकी (Pending)' करायचा का?`,
        () => adminSetLaniStatus(varganiId, passIndex, false, refreshPassModal)
      );
    }

    function findPassByCode(rawInput) {
      const cleaned = String(rawInput || '').trim().toUpperCase();
      if (!cleaned) return null;

      // Support entering only digits (e.g. "0001" or "1") -> auto-match "HK-SMM-2027-0001"
      let targetFull = cleaned;
      if (/^\d{1,4}$/.test(cleaned)) {
        targetFull = `HK-SMM-2027-${cleaned.padStart(4, '0')}`;
      }

      for (const r of state.registrations.vargani) {
        const parts = getVarganiParts(r);
        for (let i = 1; i <= parts.totalPasses; i++) {
          const code = getPassCode(r, i).toUpperCase();
          if (code === cleaned || code === targetFull) {
            return { record: r, passIndex: i, passCode: getPassCode(r, i), totalPasses: parts.totalPasses };
          }
        }
      }
      return null;
    }

    function processLaniPassScan(rawCode, fromCamera = false) {
      const trimmed = String(rawCode || '').trim();
      if (!trimmed) {
        showToast('कृपया पास क्रमांक टाका किंवा QR स्कॅन करा', true);
        return;
      }

      // Debounce rapid duplicate frames from camera within 2.5 seconds for the exact same scan
      if (fromCamera) {
        const now = Date.now();
        if (trimmed.toUpperCase() === laniLastCameraCode && (now - laniLastCameraTime) < 2500) {
          return;
        }
        laniLastCameraCode = trimmed.toUpperCase();
        laniLastCameraTime = now;
      }

      const match = findPassByCode(trimmed);
      if (!match) {
        playBeep(false);
        laniLastScanResult = {
          type: 'invalid',
          code: trimmed,
          message: `पास क्रमांक '${trimmed}' सिस्टीममध्ये सापडला नाही. कृपया अचूक QR कोड स्कॅन करा.`
        };
        renderAll();
          showToast('अवैध पास क्रमांक (Invalid Pass)', true);
        return;
      }

      const { record, passIndex, passCode, totalPasses } = match;

      if (record.status !== 'Paid') {
        playBeep(false);
        laniLastScanResult = {
          type: 'unpaid',
          code: passCode,
          recordId: record.id,
          name: record.name,
          message: `${record.name} यांचे वर्गणी पेमेंट अद्याप 'बाकी (Pending)' आहे. पेमेंट भरल्यावरच लाणी देता येईल.`
        };
        renderAll();
          showToast('पेमेंट बाकी आहे — लाणी देता येणार नाही', true);
        return;
      }

      // ONE-TIME SCAN LOCK CHECK
      const existingClaim = getPassClaimInfo(record, passIndex);
      if (existingClaim) {
        playBeep(false);
        laniLastScanResult = {
          type: 'duplicate',
          code: passCode,
          recordId: record.id,
          passIndex,
          totalPasses,
          name: record.name,
          claimedAt: existingClaim.claimedAt,
          message: `हा पास आधीच स्कॅन झाला आहे! ${record.name} यांना या पासवर (${passCode}) लाणी यापूर्वीच दिली गेली आहे.`
        };
        renderAll();
          showToast('थांबा! हा QR पास आधीच वापरला गेला आहे!', true);
        return;
      }

      // FIRST VALID SCAN -> MARK GREEN TICK & LOCK
      if (!record.laniClaims) record.laniClaims = {};
      const nowStr = new Date().toLocaleString('mr-IN', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
      record.laniClaims[String(passIndex)] = {
        claimed: true,
        claimedAt: nowStr,
        passCode
      };
      record.updatedAt = Date.now();

      saveState();
      playBeep(true);

      laniLastScanResult = {
        type: 'success',
        code: passCode,
        recordId: record.id,
        passIndex,
        totalPasses,
        name: record.name,
        mobile: record.mobile || '',
        claimedAt: nowStr,
        message: `${record.name} यांच्या पासवर (${passCode}) लाणी यशस्वीरित्या नोंदवली गेली (✔ Green Tick).`
      };

      renderAll();
      showToast(`✔ ${record.name} — लाणी नोंदवली गेली!`);

      if (laniAutoWhatsApp) {
        sendWhatsAppLaniReceived(record.id, passIndex);
      }
    }

    function getLaniReaderElementId() {
      if (userSession && userSession.loggedIn && document.getElementById('lani-qr-reader')) {
        return 'lani-qr-reader';
      }
      return 'login-lani-qr-reader';
    }

    function openLoginLaniScannerFromApp() {
      stopLaniCamera();
      userSession = { loggedIn: false, role: userSession.role || 'member', name: userSession.name || '' };
      saveUserSession();
      applyLoginVisibility();
      const sec = document.getElementById('login-lani-scanner-section');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function renderLoginLaniScannerUI() {
      const stats = getLaniStats();
      const statsEl = document.getElementById('login-lani-stats-strip');
      if (statsEl) {
        statsEl.innerHTML = `
          <span class="px-2 py-0.5 rounded bg-navy-subtle border border-gold/30 text-navy">एकूण: ${stats.total}</span>
          <span class="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">✔ मिळाली: ${stats.claimed}</span>
          <span class="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">बाकी: ${stats.pending}</span>
        `;
      }

      const autoWaChk = document.getElementById('login-lani-auto-wa');
      if (autoWaChk) autoWaChk.checked = !!laniAutoWhatsApp;

      const box = document.getElementById('login-lani-result-box');
      if (!box) return;

      if (!laniLastScanResult) {
        box.innerHTML = '';
        return;
      }

      const res = laniLastScanResult;
      if (res.type === 'success') {
        box.innerHTML = `
          <div class="p-3.5 rounded-lg border-2 border-emerald-500 bg-emerald-50 space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <span class="w-7 h-7 rounded-full bg-emerald-600 text-white flex items-center justify-center text-sm font-bold shrink-0">✔</span>
                <div>
                  <div class="text-xs sm:text-sm font-bold text-emerald-900">लाणी यशस्वीरित्या दिली गेली! (Green Tick Marked)</div>
                  <div class="text-xs text-emerald-800 mt-0.5">${esc(res.message)}</div>
                  <div class="text-[11px] text-emerald-700 mt-0.5">वेळ: ${esc(res.claimedAt)} • पास: <span class="font-mono font-bold">${esc(res.code)}</span> (${res.passIndex}/${res.totalPasses})</div>
                </div>
              </div>
              <button type="button" onclick="laniLastScanResult=null; renderLoginLaniScannerUI();" class="text-xs text-emerald-700 hover:underline">✕</button>
            </div>
            <div class="flex flex-wrap gap-2 pt-0.5">
              <button type="button" onclick="sendWhatsAppLaniReceived('${res.recordId}', ${res.passIndex})" class="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700">
                लाणी मिळाली — WhatsApp पाठवा
              </button>
              <button type="button" onclick="openHaldiPassModal('${res.recordId}')" class="px-3 py-1.5 text-xs font-semibold text-navy bg-white border border-navy/30 rounded hover:bg-navy-subtle">
                ✔ Green Tick पास पहा
              </button>
            </div>
          </div>
        `;
      } else if (res.type === 'duplicate') {
        box.innerHTML = `
          <div class="p-3.5 rounded-lg border-2 border-red-600 bg-red-50">
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <span class="w-7 h-7 rounded-full bg-red-600 text-white flex items-center justify-center text-sm font-bold shrink-0">✕</span>
                <div>
                  <div class="text-xs sm:text-sm font-bold text-red-900">थांबा! हा QR पास आधीच स्कॅन झाला आहे (Duplicate Blocked)</div>
                  <div class="text-xs text-red-800 mt-0.5">${esc(res.message)}</div>
                  <div class="text-[11px] text-red-700 font-semibold mt-0.5">मागील वितरण वेळ: ${esc(res.claimedAt)} • पुन्हा लाणी देऊ नका!</div>
                </div>
              </div>
              <button type="button" onclick="laniLastScanResult=null; renderLoginLaniScannerUI();" class="text-xs text-red-700 hover:underline">✕</button>
            </div>
          </div>
        `;
      } else {
        box.innerHTML = `
          <div class="p-3 rounded-lg border border-red-300 bg-red-50 flex items-center justify-between gap-2">
            <div class="text-xs font-semibold text-red-800">⚠ ${esc(res.message)}</div>
            <button type="button" onclick="laniLastScanResult=null; renderLoginLaniScannerUI();" class="text-xs text-red-700 hover:underline">✕</button>
          </div>
        `;
      }
    }

    function submitManualLaniCode() {
      const el = document.getElementById('login-lani-manual-code') || document.getElementById('lani-manual-code');
      if (!el) return;
      const code = el.value.trim();
      el.value = '';
      processLaniPassScan(code, false);
    }

    async function decodeQRFromImageElement(img) {
      // 1. Try native BarcodeDetector first (Android Chrome built-in, very fast & offline)
      if ('BarcodeDetector' in window) {
        try {
          const detector = new BarcodeDetector({ formats: ['qr_code'] });
          const barcodes = await detector.detect(img);
          if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
            return barcodes[0].rawValue;
          }
        } catch (e) {}
      }

      // 2. Try jsQR across multiple scales (handles high-res 12MP-50MP mobile camera photos)
      if (typeof jsQR === 'function') {
        const maxSizes = [1200, 800, 1600];
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        for (const maxDim of maxSizes) {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) break;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' });
          if (code && code.data) {
            return code.data;
          }
        }
      }
      return null;
    }

    async function scanLaniQRFromFile(event) {
      const file = event && event.target && event.target.files && event.target.files[0];
      if (!file) return;

      showToast('QR कोड तपासत आहे...');
      try {
        let decoded = null;

        // Decode via Image + BarcodeDetector / jsQR
        const objUrl = URL.createObjectURL(file);
        try {
          const img = await new Promise((resolve, reject) => {
            const i = new Image();
            i.onload = () => resolve(i);
            i.onerror = reject;
            i.src = objUrl;
          });
          decoded = await decodeQRFromImageElement(img);
        } finally {
          URL.revokeObjectURL(objUrl);
        }

        // 3. Fallback to Html5Qrcode.scanFile if available
        if (!decoded && typeof Html5Qrcode === 'function') {
          try {
            const tempId = 'lani-qr-file-temp';
            let tempEl = document.getElementById(tempId);
            if (!tempEl) {
              tempEl = document.createElement('div');
              tempEl.id = tempId;
              tempEl.style.display = 'none';
              document.body.appendChild(tempEl);
            }
            const fileScanner = new Html5Qrcode(tempId);
            decoded = await fileScanner.scanFile(file, false);
            try { fileScanner.clear(); } catch (e) {}
          } catch (e) {}
        }

        if (decoded) {
          processLaniPassScan(decoded, false);
        } else {
          playBeep(false);
          laniLastScanResult = {
            type: 'invalid',
            code: '',
            message: 'फोटोमध्ये QR कोड स्पष्ट दिसला नाही. कृपया QR कोडच्या थोडे जवळून व स्पष्ट प्रकाशात पुन्हा फोटो काढा.'
          };
          renderAll();
              showToast('QR कोड वाचता आला नाही — जवळून स्पष्ट फोटो काढा', true);
        }
      } catch (err) {
        console.error('File QR scan error:', err);
        showToast('फोटो स्कॅन करताना अडचण आली — कृपया पुन्हा प्रयत्न करा', true);
      } finally {
        if (event && event.target) event.target.value = '';
      }
    }

    async function startLaniCamera() {
      // Mobile browsers block live camera stream on file:// or content:// URLs
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        laniLastScanResult = {
          type: 'invalid',
          code: '',
          message: 'ही फाईल थेट मोबाईल स्टोरेजवरून (Local File) उघडली असल्यामुळे ब्राउझर Live Video कॅमेरा ब्लॉक करतो. त्याऐवजी हिरवे बटण "मोबाईल कॅमेराने QR फोटो काढा" वापरा — ते लगेच काम करेल!'
        };
        renderAll();
          showToast('Local फाईलवर "कॅमेराने QR फोटो काढा" बटण वापरा!', true);
        return;
      }

      if (typeof Html5Qrcode !== 'function') {
        showToast('Live QR स्कॅनर लोड झाले नाही — "कॅमेराने QR फोटो काढा" बटण वापरा', true);
        return;
      }
      if (laniCameraActive) return;

      const readerId = getLaniReaderElementId();
      const readerEl = document.getElementById(readerId);
      if (!readerEl) return;

      try {
        laniScannerInstance = new Html5Qrcode(readerId);
        laniCameraActive = true;
        updateCameraButtonsUI();

        try {
          await laniScannerInstance.start(
            { facingMode: 'environment' },
            { fps: 10, qrbox: { width: 220, height: 220 } },
            (decodedText) => { processLaniPassScan(decodedText, true); },
            () => {}
          );
        } catch (envErr) {
          // Fallback to first available camera
          const cams = await Html5Qrcode.getCameras();
          if (!cams || cams.length === 0) throw envErr;
          const backCam = cams.find(c => /back|rear|environment/i.test(c.label)) || cams[cams.length - 1];
          await laniScannerInstance.start(
            backCam.id,
            { fps: 10, qrbox: { width: 220, height: 220 } },
            (decodedText) => { processLaniPassScan(decodedText, true); },
            () => {}
          );
        }
      } catch (err) {
        console.error('Camera start error:', err);
        laniCameraActive = false;
        laniScannerInstance = null;
        updateCameraButtonsUI();
        showToast('Live कॅमेरा सुरू झाला नाही — "कॅमेराने QR फोटो काढा" बटण वापरा', true);
      }
    }

    async function stopLaniCamera() {
      if (laniScannerInstance && laniCameraActive) {
        try {
          await laniScannerInstance.stop();
          await laniScannerInstance.clear();
        } catch (e) {}
      }
      laniScannerInstance = null;
      laniCameraActive = false;
      updateCameraButtonsUI();
    }

    function updateCameraButtonsUI() {
      ['btn-start-lani-cam', 'login-btn-start-lani-cam'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.classList.toggle('hidden', laniCameraActive);
      });
      ['btn-stop-lani-cam', 'login-btn-stop-lani-cam'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.classList.toggle('hidden', !laniCameraActive);
      });
    }

    function toggleLaniAutoWA(checked) {
      laniAutoWhatsApp = !!checked;
    }

    function setLaniFilter(mode) {
      laniFilterMode = mode;
      renderAll();
    }

    function setLaniSearch(val) {
      laniSearchQuery = val;
      renderAll();
      const inp = document.getElementById('lani-search-input');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    }

    function renderPage7LaniScannerModule() {
      if (isMemberRole()) {
        return `
          <div class="p-8 rounded-xl border border-amber-200 bg-amber-50 text-center space-y-3 max-w-lg mx-auto my-8">
            <h2 class="text-lg font-bold text-navy">लाणी QR स्कॅनर मॉड्यूल — मर्यादित प्रवेश</h2>
            <p class="text-xs sm:text-sm text-gray-700">
              हा विभाग फक्त <strong>कार्यकर्ता (Karyakarta)</strong>, <strong>खजिनदार (Khajindar)</strong> व <strong>अध्यक्ष (Adhyaksha / Admin)</strong> यांच्यासाठी आहे.
            </p>
            <button type="button" onclick="openRoleModal()" class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">
              कार्यकर्ता / खजिनदार / अध्यक्ष लॉगिन निवडा
            </button>
          </div>
        `;
      }

      const roleLabel = isAdminRole()
        ? 'अध्यक्ष / Admin'
        : isKhajindarOrAdmin()
          ? 'खजिनदार (Khajindar)'
          : `कार्यकर्ता (${userSession.name || 'Karyakarta'})`;

      return `
        <div class="space-y-5">
          <div class="mod-page-header">
            <div class="flex items-center gap-3">
              <span class="mod-icon-badge">📷</span>
              <div>
                <h2 class="text-lg sm:text-xl font-bold text-navy">५. हळदीकुंकू व लाणी पास QR स्कॅनर</h2>
                <p class="text-xs text-gray-500 mt-0.5">
                  वन-टाईम QR तपासणी मॉड्यूल • प्रवेश: <strong>${esc(roleLabel)}</strong>
                </p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" onclick="openPrintOptionsModal('laniPasses')" class="px-3.5 py-1.5 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-full hover:bg-navy hover:text-white transition">🖨️ लाणी यादी प्रिंट</button>
              <span class="px-3.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                ✔ कार्यकर्ता • खजिनदार • अध्यक्ष
              </span>
            </div>
          </div>
          ${renderSubTabLaniScanner()}
        </div>
      `;
    }

    function renderSubTabLaniScanner() {
      const stats = getLaniStats();

      // Build flat list of all Paid passes
      const allPasses = [];
      state.registrations.vargani.forEach(r => {
        if (r.status === 'Paid') {
          const parts = getVarganiParts(r);
          for (let i = 1; i <= parts.totalPasses; i++) {
            const passCode = getPassCode(r, i);
            const claimInfo = getPassClaimInfo(r, i);
            allPasses.push({
              record: r,
              passIndex: i,
              totalPasses: parts.totalPasses,
              passCode,
              isComp: i === 1,
              claimed: !!claimInfo,
              claimedAt: claimInfo ? claimInfo.claimedAt : ''
            });
          }
        }
      });

      const q = laniSearchQuery.trim().toLowerCase();
      const filteredPasses = allPasses.filter(p => {
        if (laniFilterMode === 'CLAIMED' && !p.claimed) return false;
        if (laniFilterMode === 'PENDING' && p.claimed) return false;
        if (q) {
          const hay = `${p.record.name} ${p.record.mobile || ''} ${p.passCode} ${p.record.receiptNo || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      // Render last scan alert card
      let resultHtml = '';
      if (laniLastScanResult) {
        const res = laniLastScanResult;
        if (res.type === 'success') {
          resultHtml = `
            <div class="p-4 rounded-md border-2 border-emerald-500 bg-emerald-50 space-y-2.5">
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-2.5">
                  <span class="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center text-lg font-bold shrink-0">✔</span>
                  <div>
                    <div class="text-sm font-bold text-emerald-900">लाणी यशस्वीरित्या दिली गेली! (Green Tick Marked)</div>
                    <div class="text-xs text-emerald-800 mt-0.5">${esc(res.message)}</div>
                    <div class="text-[11px] text-emerald-700 mt-0.5">वेळ: ${esc(res.claimedAt)} • पास: <span class="font-mono font-bold">${esc(res.code)}</span> (${res.passIndex}/${res.totalPasses})</div>
                  </div>
                </div>
                <button type="button" onclick="laniLastScanResult=null; renderAll();" class="text-xs text-emerald-700 hover:underline">✕</button>
              </div>
              <div class="flex flex-wrap gap-2 pt-1">
                <button type="button" onclick="sendWhatsAppLaniReceived('${res.recordId}', ${res.passIndex})" class="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700">
                  लाणी मिळाली — WhatsApp पाठवा
                </button>
                <button type="button" onclick="openHaldiPassModal('${res.recordId}')" class="px-3 py-1.5 text-xs font-semibold text-navy bg-white border border-navy/30 rounded hover:bg-navy-subtle">
                  ✔ Green Tick पास पहा
                </button>
              </div>
            </div>
          `;
        } else if (res.type === 'duplicate') {
          resultHtml = `
            <div class="p-4 rounded-md border-2 border-red-600 bg-red-50 space-y-2">
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-2.5">
                  <span class="w-8 h-8 rounded-full bg-red-600 text-white flex items-center justify-center text-lg font-bold shrink-0">✕</span>
                  <div>
                    <div class="text-sm font-bold text-red-900">थांबा! हा QR पास आधीच स्कॅन झाला आहे (Duplicate Blocked)</div>
                    <div class="text-xs text-red-800 mt-0.5">${esc(res.message)}</div>
                    <div class="text-[11px] text-red-700 font-semibold mt-0.5">मागील वितरण वेळ: ${esc(res.claimedAt)} • पुन्हा लाणी देऊ नका!</div>
                  </div>
                </div>
                <button type="button" onclick="laniLastScanResult=null; renderAll();" class="text-xs text-red-700 hover:underline">✕</button>
              </div>
            </div>
          `;
        } else {
          resultHtml = `
            <div class="p-3.5 rounded-md border border-red-300 bg-red-50 flex items-center justify-between gap-2">
              <div class="text-xs font-semibold text-red-800">⚠ ${esc(res.message)}</div>
              <button type="button" onclick="laniLastScanResult=null; renderAll();" class="text-xs text-red-700 hover:underline">✕</button>
            </div>
          `;
        }
      }

      return `
        <div class="space-y-5">
          <!-- Stats Strip -->
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="p-3.5 rounded border border-navy/20 bg-navy-subtle">
              <div class="text-xs text-navy">एकूण जारी हळदीकुंकू पास (Paid)</div>
              <div class="text-xl font-bold text-navy mt-0.5">${stats.total} पास</div>
            </div>
            <div class="p-3.5 rounded border border-emerald-200 bg-emerald-50">
              <div class="text-xs text-emerald-800">✔ लाणी मिळाली (Distributed)</div>
              <div class="text-xl font-bold text-emerald-900 mt-0.5">${stats.claimed} पास</div>
            </div>
            <div class="p-3.5 rounded border border-amber-200 bg-amber-50">
              <div class="text-xs text-amber-800">लाणी बाकी (Pending)</div>
              <div class="text-xl font-bold text-amber-900 mt-0.5">${stats.pending} पास</div>
            </div>
          </div>

          ${resultHtml}

          <!-- Scanner Workspace -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <!-- Camera QR Scanner (Mobile Photo Capture + Live Camera) -->
            <div class="p-4 rounded border border-gray-200 bg-gray-50 space-y-3">
              <div>
                <h3 class="text-sm font-bold text-navy">मोबाईल कॅमेरा QR कोड स्कॅनर</h3>
                <p class="text-[11px] text-gray-600 mt-0.5">मोबाईलवर खालील हिरवे बटण दाबून पासवरील QR कोडचा फोटो काढा — एकदा स्कॅन झाल्यावर पास लॉक होतो.</p>
              </div>

              <!-- 100% Reliable Mobile Native Camera Capture (Works on Local HTML Files) -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label class="flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-bold text-white bg-emerald-600 rounded hover:bg-emerald-700 cursor-pointer transition text-center shadow-sm">
                  <span>📷 मोबाईल कॅमेराने QR फोटो काढा</span>
                  <input type="file" accept="image/*" capture="environment" class="hidden" onchange="scanLaniQRFromFile(event)" />
                </label>
                <label class="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-navy bg-white border border-navy/30 rounded hover:bg-navy-subtle cursor-pointer transition text-center">
                  <span>🖼 गॅलरीतून QR इमेज निवडा</span>
                  <input type="file" accept="image/*" class="hidden" onchange="scanLaniQRFromFile(event)" />
                </label>
              </div>

              <!-- Optional Live Video Camera (Works on HTTPS / Laptop) -->
              <div class="pt-2 border-t border-gray-200">
                <div class="flex items-center justify-between gap-2 mb-2">
                  <span class="text-[11px] font-medium text-gray-600">Live व्हिडिओ कॅमेरा (फक्त HTTPS / लॅपटॉपसाठी):</span>
                  <button id="btn-start-lani-cam" type="button" onclick="startLaniCamera()" class="px-3 py-1.5 text-[11px] font-semibold text-white bg-navy rounded hover:bg-navy-light">
                    Live कॅमेरा सुरू करा
                  </button>
                  <button id="btn-stop-lani-cam" type="button" onclick="stopLaniCamera()" class="hidden px-3 py-1.5 text-[11px] font-semibold text-white bg-red-600 rounded hover:bg-red-700">
                    कॅमेरा बंद करा
                  </button>
                </div>
                <div id="lani-qr-reader" class="w-full min-h-[110px] bg-white border border-dashed border-gray-300 rounded flex items-center justify-center text-[11px] text-gray-400 overflow-hidden px-3 text-center">
                  मोबाईलवर वरील "📷 मोबाईल कॅमेराने QR फोटो काढा" बटण वापरा
                </div>
              </div>
            </div>

            <!-- Manual Pass Code / USB Scanner Input -->
            <div class="p-4 rounded border border-gray-200 bg-gray-50 flex flex-col justify-between space-y-3">
              <div class="space-y-3">
                <div>
                  <h3 class="text-sm font-bold text-navy">जलद पास क्रमांक एन्ट्री (४ अंक किंवा पूर्ण क्र.)</h3>
                  <p class="text-[11px] text-gray-500">फक्त शेवटचे ४ अंक (उदा. <span class="font-mono font-bold text-navy">0001</span>) किंवा पूर्ण पास क्र. (<span class="font-mono">HK-SMM-2027-0001</span>) टाका — दोन्ही चालतील.</p>
                </div>
                <div class="flex gap-2">
                  <input id="lani-manual-code" type="text" placeholder="उदा. 0001 किंवा HK-SMM-2027-0001"
                    onkeydown="if(event.key==='Enter') submitManualLaniCode()"
                    class="flex-1 px-3 py-2 text-xs font-mono bg-white border border-gray-300 rounded focus:outline-none focus:border-navy" />
                  <button type="button" onclick="submitManualLaniCode()" class="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700">
                    ✔ तपासा व लाणी द्या
                  </button>
                </div>
              </div>

              <div class="p-3 rounded bg-white border border-gray-200">
                <label class="flex items-center gap-2 text-xs text-gray-800 cursor-pointer">
                  <input type="checkbox" ${laniAutoWhatsApp ? 'checked' : ''} onchange="toggleLaniAutoWA(this.checked)" class="rounded border-gray-300 text-navy" />
                  <span>स्कॅन यशस्वी झाल्यावर <strong>'लाणी मिळाली' WhatsApp मेसेज</strong> आपोआप उघडा</span>
                </label>
                <p class="text-[11px] text-gray-500 mt-1.5">
                  टीप: एकाच पासवर दुसऱ्यांदा स्कॅन करण्याचा प्रयत्न केल्यास लाल चेतावणी (Duplicate Alert) येईल आणि पुन्हा लाणी नोंदवली जाणार नाही.
                </p>
              </div>
            </div>
          </div>

          <!-- Passes Tracking List -->
          <div class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap gap-1.5">
                <button type="button" onclick="setLaniFilter('ALL')" class="px-3 py-1.5 text-xs rounded border ${laniFilterMode === 'ALL' ? 'bg-navy text-white border-navy font-semibold' : 'bg-white text-gray-700 border-gray-300'}">सर्व (${allPasses.length})</button>
                <button type="button" onclick="setLaniFilter('PENDING')" class="px-3 py-1.5 text-xs rounded border ${laniFilterMode === 'PENDING' ? 'bg-amber-600 text-white border-amber-600 font-semibold' : 'bg-white text-gray-700 border-gray-300'}">लाणी बाकी (${stats.pending})</button>
                <button type="button" onclick="setLaniFilter('CLAIMED')" class="px-3 py-1.5 text-xs rounded border ${laniFilterMode === 'CLAIMED' ? 'bg-emerald-600 text-white border-emerald-600 font-semibold' : 'bg-white text-gray-700 border-gray-300'}">✔ लाणी मिळाली (${stats.claimed})</button>
              </div>
              <input id="lani-search-input" type="text" value="${esc(laniSearchQuery)}" oninput="setLaniSearch(this.value)" placeholder="नाव, मोबाईल किंवा पास क्र. शोधा..." class="px-3 py-1.5 text-xs bg-white border border-gray-300 rounded w-full sm:w-64" />
            </div>

            <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto border border-gray-200 rounded">
              <table class="w-full text-left border-collapse text-xs sm:text-sm">
                <thead class="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                  <tr>
                    <th class="py-2.5 px-3">पास क्र. (QR Code)</th>
                    <th class="py-2.5 px-3">सदस्याचे नाव</th>
                    <th class="py-2.5 px-3">प्रकार</th>
                    <th class="py-2.5 px-3">लाणी स्थिती</th>
                    <th class="py-2.5 px-3">वेळ</th>
                    <th class="py-2.5 px-3 text-right">कृती</th>
                  </tr>
                </thead>
                <tbody>
                  ${filteredPasses.length === 0
                    ? `<tr><td colspan="6" class="py-6 text-center text-xs text-gray-500">कोणतेही पेड (Paid) हळदीकुंकू पास उपलब्ध नाहीत.</td></tr>`
                    : filteredPasses.map(p => `
                      <tr class="border-b border-gray-100 ${p.claimed ? 'bg-emerald-50/30' : ''}">
                        <td class="py-2.5 px-3 font-mono text-xs font-bold text-navy">${esc(p.passCode)}</td>
                        <td class="py-2.5 px-3">
                          <div class="font-medium">${esc(p.record.name)}</div>
                          ${p.record.mobile ? `<div class="text-[11px] text-gray-500">${esc(p.record.mobile)}</div>` : ''}
                        </td>
                        <td class="py-2.5 px-3 text-xs">${p.isComp ? 'वर्गणीत समाविष्ट' : 'अतिरिक्त (₹५०)'} (${p.passIndex}/${p.totalPasses})</td>
                        <td class="py-2.5 px-3">
                          ${p.claimed
                            ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-xs font-bold">✔ लाणी मिळाली</span>`
                            : `<span class="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">बाकी</span>`
                          }
                        </td>
                        <td class="py-2.5 px-3 text-xs text-gray-600">${esc(p.claimedAt || '-')}</td>
                        <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                          ${!p.claimed
                            ? `<button type="button" onclick="processLaniPassScan('${esc(p.passCode)}', false)" class="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700">✔ लाणी द्या</button>`
                            : `<button type="button" onclick="sendWhatsAppLaniReceived('${p.record.id}', ${p.passIndex})" class="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700">लाणी WA</button>
                               ${isKhajindarOrAdmin() ? `<button type="button" onclick="adminResetLaniConfirm('${p.record.id}', ${p.passIndex}, false)" class="px-2 py-1 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100" title="अध्यक्ष एडिट: लाणी बाकी करा">✎ बाकी करा</button>` : ''}`
                          }
                          <button type="button" onclick="openHaldiPassModal('${p.record.id}')" class="px-2 py-1 text-xs font-medium text-navy bg-navy-subtle border border-navy/20 rounded hover:bg-navy hover:text-white">पास पहा</button>
                        </td>
                      </tr>
                    `).join('')
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    }

    // ==================== DONATION PAVATI (SCHOOL STUDENTS, PARTICIPANTS GIFTS, HALDI KUNKU LANI) ====================
    const DONATION_PURPOSES = [
      'शालेय विद्यार्थी मदत (School Students)',
      'सहभागी भेटवस्तू / बक्षिसे (Participants Gifts)',
      'हळदीकुंकू व लाणी (Haldi Kunku & Lani)',
      'स्नेहभोजन / मिठाई (Food / Sweets)',
      'सर्वसाधारण देणगी (General Donation)'
    ];

    function renderSubTabDonations() {
      const rows = getVisibleDonations();
      const donationsPaid = rows.filter(d => d.status === 'Paid').reduce((s, d) => s + (Number(d.amount) || 0), 0);
      const donationsPending = rows.filter(d => d.status !== 'Paid').reduce((s, d) => s + (Number(d.amount) || 0), 0);
      const m = { donationsPaid, donationsPending };
      const donRoleNote = isKaryakartaRole()
        ? `<div class="p-2.5 rounded border border-amber-200 bg-amber-50/70 text-xs text-amber-900 flex items-center justify-between gap-2">
             <span><strong>कार्यकर्ता मोड (${esc(userSession.name || 'नाव सेट नाही')}):</strong> येथे फक्त तुम्ही गोळा केलेल्या देणग्या दिसत आहेत.</span>
             <button type="button" onclick="openRoleModal()" class="text-navy font-semibold hover:underline">रोल बदला</button>
           </div>`
        : '';

      const byPurpose = (keyword) => rows
        .filter(d => d.status === 'Paid' && String(d.purpose || '').includes(keyword))
        .reduce((s, d) => s + (Number(d.amount) || 0), 0);

      const schoolTotal = byPurpose('School Students');
      const giftsTotal = byPurpose('Participants Gifts');
      const laniTotal = byPurpose('Haldi Kunku');

      return `
        <div class="space-y-4">
          ${donRoleNote}
          <!-- Donation Summary Strip -->
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <div class="p-3.5 rounded border border-emerald-200 bg-emerald-50">
              <div class="text-xs text-emerald-800">एकूण जमा देणगी (Collected)</div>
              <div class="text-xl font-bold text-emerald-900 mt-0.5">${formatINR(m.donationsPaid)}</div>
              ${m.donationsPending > 0 ? `<div class="text-[11px] text-amber-800 mt-0.5">बाकी: ${formatINR(m.donationsPending)}</div>` : ''}
            </div>
            <div class="p-3.5 rounded border border-navy/20 bg-navy-subtle">
              <div class="text-xs text-navy">शालेय विद्यार्थी मदत</div>
              <div class="text-lg font-bold text-navy mt-0.5">${formatINR(schoolTotal)}</div>
            </div>
            <div class="p-3.5 rounded border border-gray-200 bg-white">
              <div class="text-xs text-gray-600">सहभागी भेटवस्तू (Gifts)</div>
              <div class="text-lg font-bold text-navy mt-0.5">${formatINR(giftsTotal)}</div>
            </div>
            <div class="p-3.5 rounded border border-amber-200 bg-amber-50">
              <div class="text-xs text-amber-900">हळदीकुंकू व लाणी</div>
              <div class="text-lg font-bold text-amber-900 mt-0.5">${formatINR(laniTotal)}</div>
            </div>
          </div>

          <!-- Add Donation Panel -->
          <div class="p-4 rounded border border-gray-200 bg-gray-50 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-bold text-navy">नवीन देणगी नोंद व अधिकृत देणगी पावती (Donation Receipt)</span>
              <span class="text-[11px] text-gray-600">जमा देणगी आपोआप <strong>५. अंदाजपत्रक व हिशेब</strong> मध्ये जोडली जाते.</span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">देणगीदाराचे नाव (Donor Name) *</label>
                <input id="don-name" type="text" placeholder="देणगीदाराचे पूर्ण नाव" onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">मोबाईल क्रमांक</label>
                <input id="don-mobile" type="tel" placeholder="मोबाईल नं." onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">देणगीचा हेतू (Purpose) *</label>
                <select id="don-purpose" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                  ${DONATION_PURPOSES.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">देणगी रक्कम (₹) *</label>
                <input id="don-amount" type="number" min="0" placeholder="उदा. 1100 / 2100" oninput="refreshUpiPaymentBox('donation')" onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              </div>

              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">पावती क्र. (रिकामे सोडल्यास Auto)</label>
                <input id="don-receipt" type="text" placeholder="उदा. DON-2027-001" onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">माध्यम (Mode)</label>
                <select id="don-mode" onchange="refreshUpiPaymentBox('donation')" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                  <option value="UPI">UPI</option>
                  <option value="Cash">रोख (Cash)</option>
                  <option value="Bank Transfer">बँक ट्रान्सफर</option>
                  <option value="Cheque">चेक (Cheque)</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">स्थिती (Status)</label>
                <select id="don-status" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                  <option value="Paid">जमा झाले (Paid)</option>
                  <option value="Pending">बाकी (Pending)</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">स्वीकारणाऱ्याचे नाव (Receiver) *</label>
                <input id="don-receiver" type="text" value="${isKaryakartaRole() ? esc(userSession.name) : ''}" ${isKaryakartaRole() && userSession.name ? 'readonly' : ''} placeholder="पावती देणाऱ्याचे नाव *" onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs ${isKaryakartaRole() && userSession.name ? 'bg-gray-100 text-gray-700' : 'bg-white'} border border-gray-300 rounded" />
              </div>

              <div>
                <label class="block text-[11px] font-medium text-gray-600 mb-1">देणगीदाराचा PAN क्र. (80G साठी पर्यायी)</label>
                <input id="don-pan" type="text" placeholder="उदा. ABCDE1234F" onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs font-mono uppercase bg-white border border-gray-300 rounded" />
              </div>
              <div class="sm:col-span-2 lg:col-span-2">
                <label class="block text-[11px] font-medium text-gray-600 mb-1">देणगीदाराचा पत्ता (80G / Form 10BE साठी पर्यायी)</label>
                <input id="don-address" type="text" placeholder="उदा. पालडी, अहमदाबाद" onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              </div>
              <div class="sm:col-span-2 lg:col-span-3">
                <label class="block text-[11px] font-medium text-gray-600 mb-1">विशेष तपशील / शेरा (Optional)</label>
                <input id="don-notes" type="text" placeholder="उदा. १०वी विद्यार्थ्यांसाठी बक्षिसे / हळदीकुंकू लाणी प्रायोजकत्व..." onkeydown="if(event.key==='Enter') addDonation()" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              </div>
              <div class="flex items-end">
                <button id="btn-add-donation" type="button" onclick="addDonation()" class="w-full px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">
                  + देणगी जोडा व पावती काढा
                </button>
              </div>
            </div>

            <!-- UPI QR & Mandatory Receipt Upload Panel -->
            <div id="don-upi-qr-panel" class="p-4 rounded-xl border-2 border-navy/30 bg-navy-subtle/40 flex flex-col sm:flex-row items-center gap-4">
              <div class="bg-white p-2.5 rounded-xl border border-stone-300 shadow-xs text-center shrink-0">
                <img id="don-upi-qr-img" src="${buildUpiPaymentQrDataURL(0, 'Sammelan 2027 Donation')}" alt="UPI QR Code" class="w-36 h-36 mx-auto object-contain" />
                <div class="text-[11px] font-mono font-bold text-navy mt-1">9033262351@yescred</div>
              </div>
              <div class="flex-1 space-y-2 text-xs w-full">
                <div class="font-bold text-navy text-sm">📱 UPI देणगी पेमेंट स्कॅन करा (रक्कम: <span id="don-upi-qr-amt">₹0</span>)</div>
                <p class="text-gray-600">वरील QR कोड स्कॅन करून देणगी रक्कम जमा करा व पेमेंटची पावती अपलोड करा.</p>
                <div>
                  <label class="block text-xs font-bold text-gray-800 mb-1">UPI पेमेंट पावती अपलोड करा (Receipt Screenshot/Photo) *</label>
                  <input id="don-upi-receipt-file" type="file" accept="image/*" onchange="handlePaymentReceiptFileChange('donation', this)"
                    class="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-lg" />
                  <div id="don-upi-receipt-preview">
                    ${donationReceiptUploadData
                      ? `<div class="mt-2 flex items-center gap-2 text-xs text-emerald-700 font-semibold">
                           <img src="${donationReceiptUploadData}" alt="Uploaded Receipt" class="w-12 h-12 object-cover rounded border border-emerald-300" />
                           <span>✔ पेमेंट पावती जोडली गेली आहे</span>
                         </div>`
                      : `<div class="mt-1 text-[11px] text-red-600 font-semibold">* UPI पेमेंट केल्यानंतर पावतीचा स्क्रीनशॉट/फोटो अपलोड करणे अनिवार्य आहे.</div>`
                    }
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Donations Filter Strip & Table -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span class="font-bold text-gray-700">फिल्टर:</span>
              <button type="button" onclick="window.donationStatusFilter='ALL'; renderAll();" class="px-2.5 py-1 rounded-full font-semibold border ${(window.donationStatusFilter || 'ALL') === 'ALL' ? 'bg-navy text-white border-navy' : 'bg-white text-gray-700 border-stone-300'}">सर्व (${rows.length})</button>
              <button type="button" onclick="window.donationStatusFilter='Paid'; renderAll();" class="px-2.5 py-1 rounded-full font-semibold border ${window.donationStatusFilter === 'Paid' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-emerald-800 border-emerald-200'}">✔ जमा (${rows.filter(d => d.status === 'Paid').length})</button>
              <button type="button" onclick="window.donationStatusFilter='Pending'; regListExpanded.donations=true; renderAll();" class="px-2.5 py-1 rounded-full font-semibold border ${window.donationStatusFilter === 'Pending' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-800 border-amber-300'}">⏳ बाकी (${rows.filter(d => d.status !== 'Paid').length})</button>
            </div>
          </div>
          ${renderShowListButton('donations', rows.length, 'देणगी यादी पहा (Show List)')}
          ${regListExpanded.donations ? `
          <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto border border-gray-200 rounded">
            <table class="w-full text-left border-collapse text-xs sm:text-sm">
              <thead class="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                <tr>
                  <th class="py-2.5 px-3">#</th>
                  <th class="py-2.5 px-3">पावती क्र.</th>
                  <th class="py-2.5 px-3">देणगीदाराचे नाव</th>
                  <th class="py-2.5 px-3">देणगीचा हेतू (Purpose)</th>
                  <th class="py-2.5 px-3">रक्कम</th>
                  <th class="py-2.5 px-3">स्वीकारणारे</th>
                  <th class="py-2.5 px-3">स्थिती</th>
                  <th class="py-2.5 px-3 text-right">पावती / कृती</th>
                </tr>
              </thead>
              <tbody>
                ${(() => {
                  const dSt = window.donationStatusFilter || 'ALL';
                  const filteredDonations = dSt === 'ALL' ? rows : rows.filter(d => d.status === dSt);
                  return filteredDonations.length === 0
                  ? `<tr><td colspan="8" class="py-6 text-center text-xs text-gray-500">या फिल्टरमध्ये कोणतीही देणगी नोंद सापडली नाही.</td></tr>`
                  : filteredDonations.map((d, i) => `
                    <tr class="border-b border-gray-100">
                      <td class="py-2.5 px-3 text-gray-500">${i + 1}</td>
                      <td class="py-2.5 px-3 font-mono text-xs font-semibold text-navy">${esc(d.receiptNo || '-')}</td>
                      <td class="py-2.5 px-3">
                        <div class="font-medium">${esc(d.name)}</div>
                        ${d.mobile ? `<div class="text-[11px] text-gray-500">${esc(d.mobile)}</div>` : ''}
                      </td>
                      <td class="py-2.5 px-3 text-xs">
                        <div class="font-medium text-gray-800">${esc(d.purpose)}</div>
                        ${d.notes ? `<div class="text-[11px] text-gray-500">${esc(d.notes)}</div>` : ''}
                      </td>
                      <td class="py-2.5 px-3 font-bold text-navy">${formatINR(d.amount)}</td>
                      <td class="py-2.5 px-3 text-xs text-gray-700">${esc(d.receiverName || '-')}</td>
                      <td class="py-2.5 px-3">
                        <button type="button" onclick="toggleRegField('donations', '${d.id}', 'status', 'Paid', 'Pending')"
                          class="px-2 py-0.5 text-xs font-semibold rounded border ${getStatusBadgeClass(d.status)}">
                          ${d.status === 'Paid' ? 'जमा' : 'बाकी'}
                        </button>
                      </td>
                      <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-1">
                        <button type="button" onclick="openDonationReceiptModal('${d.id}')" class="px-2 py-1 text-xs font-semibold text-navy bg-navy-subtle border border-navy/20 rounded hover:bg-navy hover:text-white transition">
                          पावती
                        </button>
                        <button type="button" onclick="open80GCertificateModal('${d.id}')" title="80G प्रमाणपत्र पहा व प्रिंट करा" class="px-2 py-1 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 transition">
                          80G
                        </button>
                        <button type="button" onclick="sendDonationWhatsApp('${d.id}')" class="px-2 py-1 text-xs font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700 transition">
                          WhatsApp
                        </button>
                        ${isAdminRole() ? `
                        <button type="button" onclick="openEditDonationModal('${d.id}')" title="नोंद एडिट करा (Edit)" class="px-2 py-1 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-50">✏️ एडिट</button>
                        <button type="button" onclick="deleteRegItem('donations', '${d.id}')" class="text-red-600 hover:underline text-xs ml-1" title="नोंद काढा (Delete)">🗑️ काढा</button>` : ''}
                      </td>
                    </tr>
                  `).join('');
                })()}
              </tbody>
            </table>
          </div>
          ` : ''}
        </div>
      `;
    }

    let addingDonationInProgress = false;
    async function addDonation() {
      if (addingDonationInProgress) return;
      const name = requireInput('don-name', 'देणगीदाराचे नाव');
      if (!name) return;
      const amtVal = requireInput('don-amount', 'देणगी रक्कम');
      if (!amtVal) return;
      const receiverName = requireInput('don-receiver', 'स्वीकारणाऱ्याचे नाव (Receiver)');
      if (!receiverName) return;

      if (!Array.isArray(state.registrations.donations)) {
        state.registrations.donations = [];
      }

      const mobile = document.getElementById('don-mobile').value.trim();
      const manualReceipt = document.getElementById('don-receipt').value.trim();
      const purpose = document.getElementById('don-purpose').value;
      const amount = Math.max(0, Number(amtVal) || 0);
      const mode = document.getElementById('don-mode').value;
      const status = document.getElementById('don-status').value;
      const notes = document.getElementById('don-notes').value.trim();
      const donorPan = (document.getElementById('don-pan')?.value || '').trim().toUpperCase();
      const donorAddress = (document.getElementById('don-address')?.value || '').trim();

      if (mode === 'UPI' && !donationReceiptUploadData) {
        showToast('UPI पेमेंटची पावती (Screenshot/Photo) अपलोड करणे अनिवार्य आहे!', true);
        document.getElementById('don-upi-receipt-file')?.focus();
        return;
      }

      addingDonationInProgress = true;
      const btn = document.getElementById('btn-add-donation');
      if (btn) { btn.disabled = true; btn.textContent = 'युनिक पावती तपासत आहे...'; }

      try {
        await fetchLatestFromDriveBeforeCreate();

        const normDonMob = normMobile10(mobile);
        const dupD = (state.registrations.donations || []).find(d =>
          (normDonMob && normDonMob.length === 10 && normMobile10(d.mobile) === normDonMob && Number(d.amount) === amount) ||
          (String(d.name || '').trim().toLowerCase() === name.toLowerCase() && Number(d.amount) === amount)
        );
        if (dupD && !window._confirmDupDonationBypass) {
          window._confirmDupDonationBypass = true;
          openConfirmModal(
            '⚠️ डुप्लिकेट देणगी तपासणी (Duplicate Alert)',
            `"${dupD.name}" यांची ${formatINR(dupD.amount)} देणगी (पावती: ${dupD.receiptNo || '-'}) आधीच नोंदवलेली आहे. तरीही नवीन देणगी सेव्ह करायची का?`,
            () => {
              addDonation();
            }
          );
          return;
        }
        window._confirmDupDonationBypass = false;

        let receiptNo = manualReceipt;
        if (receiptNo) {
          if (isReceiptNoTaken(receiptNo, null)) {
            showToast(`देणगी पावती क्र. '${receiptNo}' आधीच वापरला गेला आहे! कृपया रिकामा सोडा.`, true);
            const rInp = document.getElementById('don-receipt');
            if (rInp) rInp.focus();
            return;
          }
        } else {
          receiptNo = getNextDonationReceiptNo();
        }

        const nowTs = Date.now();
        const newDon = {
          id: uid('DON'),
          name,
          mobile,
          receiptNo,
          purpose,
          amount,
          mode,
          paymentReceiptImg: mode === 'UPI' ? donationReceiptUploadData : '',
          status,
          receiverName,
          notes,
          donorPan,
          donorAddress,
          date: new Date().toLocaleDateString('mr-IN'),
          isoDate: new Date().toISOString().slice(0, 10),
          createdAt: nowTs,
          updatedAt: nowTs
        };

        state.registrations.donations.push(newDon);
        donationReceiptUploadData = '';
        recordUsedNumbersFromState();
        appendAuditLog('CREATE', 'Donation', `देणगी पावती ${receiptNo}: ${name} — ${formatINR(amount)} (${mode})`);
        saveState();
        renderAll();
        showToast(`✔ युनिक देणगी पावती (${receiptNo}) तयार झाली`);
        openDonationReceiptModal(newDon.id);
      } finally {
        addingDonationInProgress = false;
        const b = document.getElementById('btn-add-donation');
        if (b) { b.disabled = false; b.textContent = '+ देणगी जोडा व पावती काढा'; }
      }
    }

    function buildDonationReceiptHTML(record) {
      const recDate = record.date || new Date().toLocaleDateString('mr-IN');
      const statusText = record.status === 'Paid' ? 'जमा झाले (Paid)' : 'बाकी (Pending)';

      return `
        <div class="border-2 border-navy rounded-md p-5 bg-white text-gray-900 relative overflow-hidden">
          <div class="h-1.5 royal-bar -mx-5 -mt-5 mb-4"></div>
          <div class="flex items-center gap-3 border-b-2 border-gold/60 pb-3 mb-4">
            <img src="${OFFICIAL_LOGO_URL}" alt="अधिकृत लोगो" class="w-14 h-14 object-contain shrink-0" />
            <div class="flex-1 text-center sm:text-left">
              <div class="text-[10px] font-bold tracking-wider uppercase text-bhagwa-dark">॥ जय शिवाजी ॥ • अधिकृत देणगी पावती / OFFICIAL DONATION RECEIPT</div>
              <h2 class="text-base sm:text-lg font-bold text-navy mt-0.5">${esc((state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust')}</h2>
              <div class="text-[11px] font-bold text-gray-800 mt-0.5">Trust Reg. No.: ${esc((state.trustDetails && state.trustDetails.regNo) || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc((state.trustDetails && state.trustDetails.societyRegNo) || 'F/23245/Ahmedabad')} (Dt. ${esc((state.trustDetails && state.trustDetails.societyRegDate) || '30/10/2026')})${state.trustDetails && state.trustDetails.panNo ? ' | PAN: ' + esc(state.trustDetails.panNo) : ''}</div>
              <div class="text-[11px] font-medium text-gray-700 mt-0.5">${esc(getActiveSammelan().title)} • ${esc(getActiveSammelan().eventDate)} • ${esc(getActiveSammelan().venue)}</div>
            </div>
          </div>

          <div class="flex justify-between items-center text-xs mb-4 bg-navy-subtle px-3 py-2 rounded border border-navy/15">
            <div><span class="text-gray-600">देणगी पावती क्र.:</span> <strong class="font-mono text-navy">${esc(record.receiptNo || '-')}</strong></div>
            <div><span class="text-gray-600">दिनांक:</span> <strong>${esc(recDate)}</strong></div>
          </div>

          <div class="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs mb-4">
            <div>
              <span class="text-gray-500 block">देणगीदाराचे नाव (Donor):</span>
              <span class="font-bold text-sm text-gray-900">${esc(record.name)}</span>
            </div>
            <div>
              <span class="text-gray-500 block">मोबाईल क्रमांक:</span>
              <span class="font-semibold text-gray-800">${esc(record.mobile || '-')}</span>
            </div>
            <div>
              <span class="text-gray-500 block">माध्यम व स्थिती:</span>
              <span class="font-semibold text-gray-800">${esc(record.mode)} — ${statusText}</span>
            </div>
            <div>
              <span class="text-gray-500 block">देणगीदाराचा PAN क्र. (80G):</span>
              <span class="font-mono font-semibold text-gray-800">${esc(record.donorPan || '-')}</span>
            </div>
            ${record.donorAddress ? `<div class="col-span-2"><span class="text-gray-500 block">पत्ता (Address):</span><span class="font-medium text-gray-800">${esc(record.donorAddress)}</span></div>` : ''}
          </div>

          <table class="w-full text-xs border-collapse border border-gray-300 mb-4">
            <thead class="bg-gray-100 text-gray-700">
              <tr>
                <th class="border border-gray-300 py-2 px-3 text-left">देणगीचा हेतू / तपशील (Donation Purpose)</th>
                <th class="border border-gray-300 py-2 px-3 text-right w-32">रक्कम (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="border border-gray-300 py-2.5 px-3">
                  <div class="font-semibold text-gray-900">${esc(record.purpose)}</div>
                  ${record.notes ? `<div class="text-[11px] text-gray-600 mt-0.5">${esc(record.notes)}</div>` : ''}
                </td>
                <td class="border border-gray-300 py-2.5 px-3 text-right font-bold text-navy">${formatINR(record.amount)}</td>
              </tr>
              <tr class="bg-navy-subtle font-bold text-navy text-sm">
                <td class="border border-gray-300 py-2.5 px-3">एकूण देणगी रक्कम (Total Donation)</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right">${formatINR(record.amount)}</td>
              </tr>
            </tbody>
          </table>

          <div class="flex items-end justify-between pt-3 border-t border-dashed border-gray-300 text-xs">
            <div class="text-[11px] text-gray-600 max-w-[58%]">
              आपल्या अमूल्य देणगीबद्दल व सामाजिक सहकार्याबद्दल सिंधुदुर्ग मित्र मंडळ आपले मनःपूर्वक आभारी आहे!
            </div>
            <div class="text-right">
              <div class="text-[11px] text-gray-500">स्वीकारणाऱ्याचे नाव (Receiver):</div>
              <div class="text-sm font-bold text-navy mt-0.5">${esc(record.receiverName || '-')}</div>
              <div class="text-[10px] text-gray-400 mt-2">अधिकृत स्वाक्षरी / डिजिटल पावती</div>
            </div>
          </div>
        </div>
      `;
    }

    function openDonationReceiptModal(donationId) {
      const record = (state.registrations.donations || []).find(x => x.id === donationId);
      if (!record) return;

      document.getElementById('receipt-modal-body').innerHTML = buildDonationReceiptHTML(record);
      document.getElementById('receipt-print-btn').onclick = () => printDonationReceipt(donationId);
      document.getElementById('receipt-img-btn').onclick = () => downloadDonationReceiptImage(donationId);

      const recWaBtn = document.getElementById('receipt-whatsapp-btn');
      const recInvBtn = document.getElementById('receipt-invite-whatsapp-btn');
      recWaBtn.textContent = 'देणगी पावती व आभार पाठवा (WhatsApp)';
      recWaBtn.onclick = () => sendDonationWhatsApp(donationId);
      recInvBtn.classList.add('hidden');
      document.getElementById('receipt-open-haldi-btn').classList.add('hidden');

      const modal = document.getElementById('receipt-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function printDonationReceipt(donationId) {
      const record = (state.registrations.donations || []).find(x => x.id === donationId);
      if (!record) return;

      printMode = 'receipt';
      const printEl = document.getElementById('print-report-container');
      printEl.innerHTML = `<div class="max-w-lg mx-auto mt-4">${buildDonationReceiptHTML(record)}</div>`;
      window.print();
    }

    async function downloadDonationReceiptImage(donationId) {
      const record = (state.registrations.donations || []).find(x => x.id === donationId);
      if (!record) return;
      try {
        showToast('देणगी पावती इमेज तयार होत आहे...');
        const blob = await renderHtmlToBlob(buildDonationReceiptHTML(record), 600);
        const safeNo = (record.receiptNo || 'donation').replace(/[^a-zA-Z0-9_-]/g, '_');
        triggerBlobDownload(blob, `Donation_Receipt_${safeNo}.png`);
        showToast('देणगी पावती इमेज (PNG) डाउनलोड झाली');
      } catch (err) {
        console.error(err);
        showToast('इमेज तयार करताना अडचण आली', true);
      }
    }

    async function sendDonationWhatsApp(donationId) {
      const record = (state.registrations.donations || []).find(x => x.id === donationId);
      if (!record) return;

      const recDate = record.date || new Date().toLocaleDateString('mr-IN');
      const message = [
        `नमस्कार ${record.name} जी,`,
        ``,
        `Sindhudurg Mitra Mandal Trust, अहमदाबाद तर्फे आपल्या अमूल्य देणगीबद्दल मनःपूर्वक आभार!`,
        ``,
        `*अधिकृत देणगी पावती तपशील*`,
        `• पावती क्र.: ${record.receiptNo || '-'}`,
        `• दिनांक: ${recDate}`,
        `• देणगीचा हेतू: ${record.purpose}`,
        record.notes ? `• तपशील: ${record.notes}` : null,
        `• *देणगी रक्कम: ${formatINR(record.amount)}* (${record.mode} — ${record.status === 'Paid' ? 'जमा / Paid' : 'बाकी / Pending'})`,
        `• स्वीकारणारे (Receiver): ${record.receiverName || '-'}`,
        ``,
        `आपल्या या सहकार्यामुळे ${getActiveSammelan().title} अधिक यशस्वी होईल.`,
        `धन्यवाद!`,
        `— Sindhudurg Mitra Mandal Trust, अहमदाबाद`
      ].filter(line => line !== null).join('\n');

      const phone = formatWhatsAppPhone(record.mobile);
      const safeNo = (record.receiptNo || 'DON2027').replace(/[^a-zA-Z0-9_-]/g, '_');

      let pngFile = null;
      try {
        showToast('देणगी पावती इमेज तयार होत आहे...');
        const blob = await renderHtmlToBlob(buildDonationReceiptHTML(record), 600);
        pngFile = new File([blob], `Donation_Receipt_${safeNo}.png`, { type: 'image/png' });
      } catch (e) {}

      if (pngFile) triggerBlobDownload(pngFile, pngFile.name);
      openDirectWhatsApp(record.mobile, message);
      showToast('थेट नंबरवर देणगी WhatsApp उघडले! पावती इमेज Downloads मधून Attach करा.');
    }

    // ==================== SUB-TAB: NEW MEMBER REGISTRATION FEES & RECEIPTS ====================
    let regFeeSearchQuery = '';
    let regFeeStatusFilter = 'ALL';

    function getVisibleRegFeeAccounts() {
      const list = (Array.isArray(state.memberAccounts) ? state.memberAccounts : []).filter(m =>
        m && (
          m.memberType === 'new' ||
          Number(m.feeAmount || 0) > 0 ||
          m.status === 'payment_pending' ||
          m.status === 'payment_submitted' ||
          m.feeStatus === 'confirmed' ||
          m.feeStatus === 'pending_confirmation'
        )
      );
      if (isKaryakartaRole()) {
        return list.filter(m => isMemberAccountInMyArea(m) || isFeeConfirmationForMe(m));
      }
      return list;
    }

    function setRegFeeSearch(val) {
      regFeeSearchQuery = String(val || '');
      renderAll();
      const inp = document.getElementById('regfee-search-input');
      if (inp) {
        inp.focus();
        try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {}
      }
    }

    function setRegFeeStatusFilter(val) {
      regFeeStatusFilter = val || 'ALL';
      renderAll();
    }

    function resendNewMemberFeeRequest(accId) {
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      openMemberWhatsAppMessage(acc.mobile, buildNewMemberFeeRequestWhatsAppMsg(acc));
      showToast(`💬 '${acc.name}' यांना नोंदणी फी रिमाइंडर पाठवण्यासाठी WhatsApp उघडले आहे.`);
    }

    function renderSubTabRegFees() {
      const allFees = getVisibleRegFeeAccounts();
      const confirmedList = allFees.filter(m => m.feeStatus === 'confirmed' || (m.status === 'approved' && m.memberType === 'new'));
      const pendingConfirmList = allFees.filter(m => m.feeStatus === 'pending_confirmation' || m.status === 'payment_submitted');
      const unpaidList = allFees.filter(m => m.status === 'payment_pending' || (m.memberType === 'new' && (!m.feeStatus || m.feeStatus === 'unpaid')));

      const totalConfirmedAmt = confirmedList.reduce((s, m) => s + Number(m.feeAmount || 0), 0);
      const totalPendingAmt = pendingConfirmList.reduce((s, m) => s + Number(m.feeAmount || 0), 0);
      const cashConfirmedAmt = confirmedList.filter(m => String(m.feeMode || '').toLowerCase() === 'cash').reduce((s, m) => s + Number(m.feeAmount || 0), 0);
      const upiConfirmedAmt = confirmedList.filter(m => String(m.feeMode || '').toLowerCase() !== 'cash').reduce((s, m) => s + Number(m.feeAmount || 0), 0);

      const q = regFeeSearchQuery.trim().toLowerCase();
      const filtered = allFees.filter(m => {
        const isConf = m.feeStatus === 'confirmed' || (m.status === 'approved' && m.memberType === 'new');
        const isPend = m.feeStatus === 'pending_confirmation' || m.status === 'payment_submitted';
        const isUnpaid = m.status === 'payment_pending' || (m.memberType === 'new' && (!m.feeStatus || m.feeStatus === 'unpaid'));

        if (regFeeStatusFilter === 'confirmed' && !isConf) return false;
        if (regFeeStatusFilter === 'pending_confirmation' && !isPend) return false;
        if (regFeeStatusFilter === 'unpaid' && !isUnpaid) return false;

        if (!q) return true;
        const hay = [
          m.name, m.mobile, m.area, m.membershipId, m.feeReceiptNo,
          m.feeReceiverName, m.feeMode, m.feeRef
        ].join(' ').toLowerCase();
        return hay.includes(q);
      }).sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0));

      return `
        <div class="space-y-4">
          <!-- KPI Summary Cards -->
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div class="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/70">
              <div class="text-[11px] font-semibold text-emerald-800">✔ नोंदणी फी जमा (Confirmed)</div>
              <div class="text-lg sm:text-xl font-bold text-emerald-900 mt-0.5">${formatINR(totalConfirmedAmt)}</div>
              <div class="text-[11px] text-emerald-700 mt-0.5">${confirmedList.length} नवीन सदस्य मंजूर</div>
            </div>
            <div class="p-3.5 rounded-xl border border-amber-200 bg-amber-50/70">
              <div class="text-[11px] font-semibold text-amber-800">⏳ पडताळणी प्रलंबित (Pending)</div>
              <div class="text-lg sm:text-xl font-bold text-amber-900 mt-0.5">${formatINR(totalPendingAmt)}</div>
              <div class="text-[11px] text-amber-700 mt-0.5">${pendingConfirmList.length} पेमेंट Confirm बाकी</div>
            </div>
            <div class="p-3.5 rounded-xl border border-rose-200 bg-rose-50/70">
              <div class="text-[11px] font-semibold text-rose-800">💳 फी भरणे बाकी (Unpaid)</div>
              <div class="text-lg sm:text-xl font-bold text-rose-900 mt-0.5">${unpaidList.length} सदस्य</div>
              <div class="text-[11px] text-rose-700 mt-0.5">नवीन सदस्य फी प्रलंबित</div>
            </div>
            <div class="p-3.5 rounded-xl border border-navy/20 bg-navy-subtle/60">
              <div class="text-[11px] font-semibold text-navy">💵 रोख / 📱 ऑनलाइन जमा</div>
              <div class="text-xs font-bold text-gray-800 mt-1">Cash: ${formatINR(cashConfirmedAmt)}</div>
              <div class="text-xs font-bold text-navy mt-0.5">UPI / Bank: ${formatINR(upiConfirmedAmt)}</div>
            </div>
          </div>

          <!-- Search & Status Filter -->
          <div class="p-3.5 rounded-xl border border-gray-200 bg-gray-50 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
            <div class="flex-1">
              <input id="regfee-search-input" type="text" value="${esc(regFeeSearchQuery)}" oninput="setRegFeeSearch(this.value)"
                placeholder="🔍 सदस्याचे नाव, मोबाईल, Membership ID, एरिया, पावती क्र. किंवा Receiver शोधा..."
                class="w-full px-3 py-2 text-xs bg-white border border-gray-300 rounded-lg" />
            </div>
            <div class="flex items-center gap-2">
              <select onchange="setRegFeeStatusFilter(this.value)" class="px-3 py-2 text-xs bg-white border border-gray-300 rounded-lg font-semibold">
                <option value="ALL" ${regFeeStatusFilter === 'ALL' ? 'selected' : ''}>सर्व नोंदी (${allFees.length})</option>
                <option value="confirmed" ${regFeeStatusFilter === 'confirmed' ? 'selected' : ''}>✔ जमा झालेले (${confirmedList.length})</option>
                <option value="pending_confirmation" ${regFeeStatusFilter === 'pending_confirmation' ? 'selected' : ''}>⏳ पडताळणी प्रलंबित (${pendingConfirmList.length})</option>
                <option value="unpaid" ${regFeeStatusFilter === 'unpaid' ? 'selected' : ''}>💳 फी भरणे बाकी (${unpaidList.length})</option>
              </select>
            </div>
          </div>

          <!-- Registration Fee Details Table -->
          <div class="overflow-x-auto border border-gray-200 rounded-xl bg-white">
            <table class="w-full text-xs text-left border-collapse min-w-[760px]">
              <thead class="bg-gray-50 text-gray-700 border-b border-gray-200">
                <tr>
                  <th class="py-2.5 px-3">पावती क्र. / दिनांक</th>
                  <th class="py-2.5 px-3">सदस्याचे नाव व ID</th>
                  <th class="py-2.5 px-3">एरिया</th>
                  <th class="py-2.5 px-3 text-right">फी रक्कम (₹)</th>
                  <th class="py-2.5 px-3">माध्यम / Ref</th>
                  <th class="py-2.5 px-3">स्वीकारणारे (Receiver)</th>
                  <th class="py-2.5 px-3">स्थिती (Status)</th>
                  <th class="py-2.5 px-3 text-right">पावती व कृती</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                ${filtered.length === 0 ? `
                  <tr>
                    <td colspan="8" class="py-8 px-4 text-center text-gray-500">
                      सध्या कोणतीही नवीन सदस्य नोंदणी फी नोंद उपलब्ध नाही.
                    </td>
                  </tr>
                ` : filtered.map(m => {
                  const isConf = m.feeStatus === 'confirmed' || (m.status === 'approved' && m.memberType === 'new');
                  const isPend = m.feeStatus === 'pending_confirmation' || m.status === 'payment_submitted';
                  const recDate = m.feeConfirmedAt || m.feeSubmittedAt || m.approvedAt || '-';
                  const statusBadge = isConf
                    ? '<span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">✔ जमा (Confirmed)</span>'
                    : isPend
                      ? '<span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900">⏳ पडताळणी बाकी</span>'
                      : '<span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">💳 फी बाकी</span>';

                  let actionBtns = '';
                  if (isConf) {
                    actionBtns = `
                      <div class="inline-flex flex-wrap justify-end gap-1.5">
                        <button type="button" onclick="openRegFeeReceiptModal('${m.id}')"
                          class="px-2.5 py-1 text-[11px] font-semibold text-white bg-navy rounded hover:bg-navy-light transition">
                          🧾 पावती पहा
                        </button>
                        <button type="button" onclick="sendRegFeeReceiptWhatsApp('${m.id}')"
                          class="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700 transition">
                          💬 WhatsApp
                        </button>
                      </div>
                    `;
                  } else if (isPend) {
                    actionBtns = canVerifyMembers() && isFeeConfirmationForMe(m)
                      ? `
                        <div class="inline-flex flex-wrap justify-end gap-1.5">
                          <button type="button" onclick="confirmMemberFeePayment('${m.id}')"
                            class="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700 transition">
                            ✔ मंजूर (Confirm)
                          </button>
                          <button type="button" onclick="rejectMemberFeePayment('${m.id}')"
                            class="px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100 transition">
                            ✕ नाकारा
                          </button>
                        </div>
                      `
                      : `<span class="text-[11px] text-amber-800 font-medium">${esc(m.feeReceiverName || 'कार्यकर्ता')} यांच्याकडे प्रलंबित</span>`;
                  } else {
                    actionBtns = `
                      <button type="button" onclick="resendNewMemberFeeRequest('${m.id}')"
                        class="px-2.5 py-1 text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 transition">
                        💬 फी रिमाइंडर
                      </button>
                    `;
                  }

                  return `
                    <tr class="hover:bg-gray-50/80">
                      <td class="py-2.5 px-3 whitespace-nowrap">
                        <div class="font-mono font-bold text-navy">${esc(m.feeReceiptNo || (isConf ? 'ऑटो जनरेट' : '-'))}</div>
                        <div class="text-[10px] text-gray-500">${esc(recDate)}</div>
                      </td>
                      <td class="py-2.5 px-3">
                        <div class="font-bold text-gray-900">${esc(m.name || '-')}</div>
                        <div class="text-[11px] text-gray-600">📞 ${esc(m.mobile || '-')}${m.membershipId ? ` • <span class="font-mono font-semibold text-navy">${esc(m.membershipId)}</span>` : ''}</div>
                      </td>
                      <td class="py-2.5 px-3 text-gray-700">${esc(m.area || '-')}</td>
                      <td class="py-2.5 px-3 text-right font-bold text-navy whitespace-nowrap">${Number(m.feeAmount || 0) > 0 ? formatINR(m.feeAmount) : '-'}</td>
                      <td class="py-2.5 px-3">
                        <div class="font-semibold text-gray-800">${esc(m.feeMode || '-')}</div>
                        ${m.feeRef ? `<div class="text-[10px] font-mono text-gray-500">Ref: ${esc(m.feeRef)}</div>` : ''}
                      </td>
                      <td class="py-2.5 px-3">
                        <div class="font-semibold text-gray-800">${esc(m.feeReceiverName || '-')}</div>
                        ${m.feeConfirmedBy ? `<div class="text-[10px] text-emerald-700">Confirm: ${esc(m.feeConfirmedBy)}</div>` : ''}
                      </td>
                      <td class="py-2.5 px-3 whitespace-nowrap">${statusBadge}</td>
                      <td class="py-2.5 px-3 text-right whitespace-nowrap">${actionBtns}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    function buildRegFeeReceiptHTML(acc) {
      const receiptNo = ensureRegFeeReceiptNo(acc);
      const recDate = acc.feeConfirmedAt || acc.feeSubmittedAt || new Date().toLocaleDateString('mr-IN');
      const isConf = acc.feeStatus === 'confirmed' || acc.status === 'approved';
      const statusText = isConf ? 'जमा झाले (Paid / Confirmed)' : 'पडताळणी प्रलंबित (Pending)';

      return `
        <div class="border-2 border-navy rounded-md p-5 bg-white text-gray-900 relative overflow-hidden">
          <div class="h-1.5 royal-bar -mx-5 -mt-5 mb-4"></div>
          <div class="flex items-center gap-3 border-b-2 border-gold/60 pb-3 mb-4">
            <img src="${OFFICIAL_LOGO_URL}" alt="अधिकृत लोगो" class="w-14 h-14 object-contain shrink-0" />
            <div class="flex-1 text-center sm:text-left">
              <div class="text-[10px] font-bold tracking-wider uppercase text-bhagwa-dark">॥ जय शिवाजी ॥ • नवीन सदस्य नोंदणी फी पावती / REGISTRATION FEE RECEIPT</div>
              <h2 class="text-base sm:text-lg font-bold text-navy mt-0.5">${esc((state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust')}</h2>
              <div class="text-[11px] font-bold text-gray-800 mt-0.5">Trust Reg. No.: ${esc((state.trustDetails && state.trustDetails.regNo) || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc((state.trustDetails && state.trustDetails.societyRegNo) || 'F/23245/Ahmedabad')} (Dt. ${esc((state.trustDetails && state.trustDetails.societyRegDate) || '30/10/2026')})</div>
              <div class="text-[11px] font-medium text-gray-700 mt-0.5">${esc(getActiveSammelan().title)} • अहमदाबाद</div>
            </div>
          </div>

          <div class="flex justify-between items-center text-xs mb-4 bg-navy-subtle px-3 py-2 rounded border border-navy/15">
            <div><span class="text-gray-600">फी पावती क्र.:</span> <strong class="font-mono text-navy">${esc(receiptNo)}</strong></div>
            <div><span class="text-gray-600">दिनांक:</span> <strong>${esc(recDate)}</strong></div>
          </div>

          <div class="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs mb-4">
            <div>
              <span class="text-gray-500 block">सदस्याचे नाव (Member Name):</span>
              <span class="font-bold text-sm text-gray-900">${esc(acc.name || '-')}</span>
            </div>
            <div>
              <span class="text-gray-500 block">Membership ID:</span>
              <span class="font-mono font-bold text-sm text-navy">${esc(acc.membershipId || '-')}</span>
            </div>
            <div>
              <span class="text-gray-500 block">मोबाईल क्रमांक:</span>
              <span class="font-semibold text-gray-800">${esc(acc.mobile || '-')}</span>
            </div>
            <div>
              <span class="text-gray-500 block">विभाग / एरिया (Area):</span>
              <span class="font-semibold text-gray-800">${esc(acc.area || '-')}</span>
            </div>
            <div>
              <span class="text-gray-500 block">पेमेंट माध्यम व स्थिती:</span>
              <span class="font-semibold text-gray-800">${esc(acc.feeMode || 'Cash')} — ${statusText}</span>
            </div>
            <div>
              <span class="text-gray-500 block">UTR / Reference क्र.:</span>
              <span class="font-mono font-semibold text-gray-800">${esc(acc.feeRef || '-')}</span>
            </div>
          </div>

          <table class="w-full text-xs border-collapse border border-gray-300 mb-4">
            <thead class="bg-gray-100 text-gray-700">
              <tr>
                <th class="border border-gray-300 py-2 px-3 text-left">तपशील (Description)</th>
                <th class="border border-gray-300 py-2 px-3 text-right w-32">रक्कम (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="border border-gray-300 py-2.5 px-3">
                  <div class="font-semibold text-gray-900">नवीन सदस्य नोंदणी फी (New Member Registration Fee)</div>
                  <div class="text-[11px] text-gray-600 mt-0.5">Sindhudurg Mitra Mandal Trust, अहमदाबाद सदस्यत्व नोंदणी</div>
                </td>
                <td class="border border-gray-300 py-2.5 px-3 text-right font-bold text-navy">${formatINR(acc.feeAmount || 0)}</td>
              </tr>
              <tr class="bg-navy-subtle font-bold text-navy text-sm">
                <td class="border border-gray-300 py-2.5 px-3">एकूण जमा फी रक्कम (Total Registration Fee)</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right">${formatINR(acc.feeAmount || 0)}</td>
              </tr>
            </tbody>
          </table>

          <div class="flex items-end justify-between pt-3 border-t border-dashed border-gray-300 text-xs">
            <div class="text-[11px] text-gray-600 max-w-[58%]">
              सिंधुदुर्ग मित्र मंडळ ट्रस्ट, अहमदाबाद परिवारात आपले हार्दिक स्वागत आहे!
            </div>
            <div class="text-right">
              <div class="text-[11px] text-gray-500">स्वीकारणारे (Receiver):</div>
              <div class="text-sm font-bold text-navy mt-0.5">${esc(acc.feeReceiverName || acc.feeConfirmedBy || '-')}</div>
              <div class="text-[10px] text-gray-400 mt-2">अधिकृत डिजिटल पावती</div>
            </div>
          </div>
        </div>
      `;
    }

    function openRegFeeReceiptModal(accId) {
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      ensureRegFeeReceiptNo(acc);

      document.getElementById('receipt-modal-body').innerHTML = buildRegFeeReceiptHTML(acc);
      document.getElementById('receipt-print-btn').onclick = () => printRegFeeReceipt(accId);
      document.getElementById('receipt-img-btn').onclick = () => downloadRegFeeReceiptImage(accId);

      const recWaBtn = document.getElementById('receipt-whatsapp-btn');
      const recInvBtn = document.getElementById('receipt-invite-whatsapp-btn');
      recWaBtn.textContent = 'नोंदणी फी पावती पाठवा (WhatsApp)';
      recWaBtn.onclick = () => sendRegFeeReceiptWhatsApp(accId);
      recInvBtn.classList.add('hidden');
      document.getElementById('receipt-open-haldi-btn').classList.add('hidden');

      const modal = document.getElementById('receipt-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function printRegFeeReceipt(accId) {
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      printMode = 'receipt';
      const printEl = document.getElementById('print-report-container');
      printEl.innerHTML = `<div class="max-w-lg mx-auto mt-4">${buildRegFeeReceiptHTML(acc)}</div>`;
      window.print();
    }

    async function downloadRegFeeReceiptImage(accId) {
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      try {
        showToast('नोंदणी फी पावती इमेज तयार होत आहे...');
        const blob = await renderHtmlToBlob(buildRegFeeReceiptHTML(acc), 600);
        const safeNo = (ensureRegFeeReceiptNo(acc) || 'regfee').replace(/[^a-zA-Z0-9_-]/g, '_');
        triggerBlobDownload(blob, `Registration_Fee_Receipt_${safeNo}.png`);
        showToast('नोंदणी फी पावती इमेज (PNG) डाउनलोड झाली');
      } catch (err) {
        console.error(err);
        showToast('इमेज तयार करताना अडचण आली', true);
      }
    }

    async function sendRegFeeReceiptWhatsApp(accId) {
      const acc = (state.memberAccounts || []).find(m => m.id === accId);
      if (!acc) return;
      const receiptNo = ensureRegFeeReceiptNo(acc);
      const recDate = acc.feeConfirmedAt || acc.feeSubmittedAt || new Date().toLocaleDateString('mr-IN');
      const message = [
        `🙏 नमस्कार ${acc.name || 'सदस्य'} जी,`,
        ``,
        `Sindhudurg Mitra Mandal Trust, अहमदाबाद मध्ये आपले हार्दिक स्वागत आहे!`,
        ``,
        `*अधिकृत नवीन सदस्य नोंदणी फी पावती*`,
        `• पावती क्र.: ${receiptNo}`,
        `• दिनांक: ${recDate}`,
        `• Membership ID: ${acc.membershipId || '-'}`,
        `• विभाग / एरिया: ${acc.area || '-'}`,
        `• *जमा नोंदणी फी: ${formatINR(acc.feeAmount || 0)}* (${acc.feeMode || 'Cash'})`,
        acc.feeRef ? `• UTR / Ref: ${acc.feeRef}` : null,
        `• स्वीकारणारे (Receiver): ${acc.feeReceiverName || acc.feeConfirmedBy || '-'}`,
        ``,
        `धन्यवाद!`,
        `— Sindhudurg Mitra Mandal Trust, अहमदाबाद`
      ].filter(line => line !== null).join('\n');

      const safeNo = (receiptNo || 'REGFEE').replace(/[^a-zA-Z0-9_-]/g, '_');
      let pngFile = null;
      try {
        showToast('नोंदणी फी पावती इमेज तयार होत आहे...');
        const blob = await renderHtmlToBlob(buildRegFeeReceiptHTML(acc), 600);
        pngFile = new File([blob], `Registration_Fee_Receipt_${safeNo}.png`, { type: 'image/png' });
      } catch (e) {}

      if (pngFile) triggerBlobDownload(pngFile, pngFile.name);
      openDirectWhatsApp(acc.mobile, message);
      showToast('थेट नंबरवर WhatsApp उघडले! पावती इमेज Downloads मधून Attach करा.');
    }

    function openEditDonationModal(id) {
      const r = (state.registrations.donations || []).find(x => x.id === id);
      if (!r) return;

      const bodyHtml = `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">देणगीदाराचे नाव *</label>
            <input id="edon-name" type="text" value="${esc(r.name)}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">मोबाईल क्रमांक</label>
            <input id="edon-mobile" type="tel" value="${esc(r.mobile || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div class="sm:col-span-2">
            <label class="block font-semibold text-gray-700 mb-1">देणगीचा हेतू (Purpose)</label>
            <select id="edon-purpose" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              ${DONATION_PURPOSES.map(p => `<option value="${esc(p)}" ${r.purpose === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">देणगी रक्कम (₹) *</label>
            <input id="edon-amount" type="number" min="0" value="${r.amount || 0}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">पावती क्र.</label>
            <input id="edon-receipt" type="text" value="${esc(r.receiptNo || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded font-mono" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">माध्यम (Mode)</label>
            <select id="edon-mode" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="UPI" ${r.mode === 'UPI' ? 'selected' : ''}>UPI</option>
              <option value="Cash" ${r.mode === 'Cash' ? 'selected' : ''}>रोख (Cash)</option>
              <option value="Bank Transfer" ${r.mode === 'Bank Transfer' ? 'selected' : ''}>बँक ट्रान्सफर</option>
              <option value="Cheque" ${r.mode === 'Cheque' ? 'selected' : ''}>चेक (Cheque)</option>
            </select>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">स्थिती (Status)</label>
            <select id="edon-status" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="Paid" ${r.status === 'Paid' ? 'selected' : ''}>जमा झाले (Paid)</option>
              <option value="Pending" ${r.status !== 'Paid' ? 'selected' : ''}>बाकी (Pending)</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label class="block font-semibold text-gray-700 mb-1">स्वीकारणाऱ्याचे नाव (Receiver) *</label>
            <input id="edon-receiver" type="text" value="${esc(r.receiverName || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">देणगीदाराचा PAN क्र. (80G)</label>
            <input id="edon-pan" type="text" value="${esc(r.donorPan || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded font-mono uppercase" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">देणगीदाराचा पत्ता</label>
            <input id="edon-address" type="text" value="${esc(r.donorAddress || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div class="sm:col-span-2">
            <label class="block font-semibold text-gray-700 mb-1">विशेष तपशील / शेरा</label>
            <input id="edon-notes" type="text" value="${esc(r.notes || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
        </div>
      `;

      showEditModal('देणगी नोंद एडिट करा (Edit Donation)', bodyHtml, () => {
        const name = requireInput('edon-name', 'देणगीदाराचे नाव');
        if (!name) return;
        const receiverName = requireInput('edon-receiver', 'स्वीकारणाऱ्याचे नाव (Receiver)');
        if (!receiverName) return;

        const editedDonReceipt = document.getElementById('edon-receipt').value.trim() || r.receiptNo;
        if (isReceiptNoTaken(editedDonReceipt, r.id)) {
          showToast(`देणगी पावती क्र. '${editedDonReceipt}' दुसऱ्या नोंदीसाठी आधीच वापरला आहे!`, true);
          return;
        }

        r.name = name;
        r.mobile = document.getElementById('edon-mobile').value.trim();
        r.purpose = document.getElementById('edon-purpose').value;
        r.amount = Math.max(0, Number(document.getElementById('edon-amount').value) || 0);
        r.receiptNo = editedDonReceipt;
        r.mode = document.getElementById('edon-mode').value;
        r.status = document.getElementById('edon-status').value;
        r.receiverName = receiverName;
        r.donorPan = (document.getElementById('edon-pan')?.value || '').trim().toUpperCase();
        r.donorAddress = (document.getElementById('edon-address')?.value || '').trim();
        r.notes = document.getElementById('edon-notes').value.trim();
        r.updatedAt = Date.now();
        recordUsedNumbersFromState();
        appendAuditLog('UPDATE', 'Donation', `देणगी पावती ${r.receiptNo} अपडेट: ${r.name} — ${formatINR(r.amount)} (${r.mode}, ${r.status})`);

        saveState();
        renderAll();
        closeEditModal();
        refreshOpenReceiptAndPassModals(r.id);
        showToast('देणगी नोंद व पावती आपोआप अपडेट झाली');
      });
    }

    function renderSubTabStudents() {
      const rows = state.registrations.students;
      const canEditStudents = canManageCommitteeSection('students');
      const studentsHeadTxt = getCommitteeHeadDisplayText('students');
      return `
        <div class="space-y-4">
          <div class="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex flex-wrap items-center gap-x-4 gap-y-1">
            <span class="font-bold text-amber-900">📌 पात्रता नियम:</span>
            <span>• <strong>१०वी व १२वी:</strong> किमान <strong>७०% (Min. 70%)</strong></span>
            <span>• <strong>पदवी (Graduation):</strong> <strong>First Class</strong> आवश्यक</span>
            <span>• <strong>प्रमाणपत्र साईझ:</strong> <strong>20 KB ते 100 KB</strong></span>
          </div>
          ${!canEditStudents ? `
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-800">
            🔒 <strong>विद्यार्थी गुणगौरव यादी अधिकार (View Only):</strong> या यादीत नाव जोडणे, एडिट किंवा डिलीट करण्याचे अधिकार फक्त जबाबदार कार्यकर्त्याकडे (किंवा अध्यक्षांकडे) आहेत — <strong>${esc(studentsHeadTxt)}</strong>
          </div>
          ` : `
          <div class="p-4 rounded border border-gray-200 bg-gray-50 space-y-2.5">
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input id="s-name" type="text" placeholder="विद्यार्थ्याचे नाव *" onkeydown="if(event.key==='Enter') addStudent()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="s-parent" type="text" placeholder="पालकांचे नाव" onkeydown="if(event.key==='Enter') addStudent()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <select id="s-exam" onchange="updateStudentResultHint('s')" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                <option value="१०वी">१०वी (10th — किमान 70%)</option>
                <option value="१२वी">१२वी (12th — किमान 70%)</option>
                <option value="डिग्री">पदवी / Graduation (First Class)</option>
                <option value="इतर">इतर विशेष यश</option>
              </select>
              <input id="s-result" type="text" placeholder="किमान 70% आवश्यक (उदा. 78.5%)" onkeydown="if(event.key==='Enter') addStudent()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="s-mobile" type="tel" placeholder="संपर्क मोबाईल नंबर" onkeydown="if(event.key==='Enter') addStudent()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <select id="s-marksheet" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                <option value="नाही">गुणपत्रिका मिळाली: नाही</option>
                <option value="होय">गुणपत्रिका मिळाली: होय</option>
              </select>
              <select id="s-gift" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                <option value="नाही">भेटवस्तू तयार: नाही</option>
                <option value="होय">भेटवस्तू तयार: होय</option>
              </select>
              <button type="button" onclick="addStudent()" class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">+ विद्यार्थी जोडा</button>
            </div>
            <div class="pt-2 border-t border-gray-200 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
              <label class="font-semibold text-navy whitespace-nowrap">📷 गुणपत्रिका / प्रमाणपत्र (20 KB ते 100 KB):</label>
              <input id="s-marksheet-file" type="file" accept="image/*" onchange="handleStudentMarksheetFileChange('staff', this)" class="text-xs bg-white border border-gray-300 rounded px-2 py-1" />
              <div id="s-marksheet-preview"></div>
            </div>
          </div>
          `}

          ${renderShowListButton('students', rows.length, 'विद्यार्थी यादी पहा (Show List)')}
          ${regListExpanded.students ? `
          <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto border border-gray-200 rounded">
            <table class="w-full text-left border-collapse text-xs sm:text-sm">
              <thead class="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                <tr>
                  <th class="py-2.5 px-3">#</th>
                  <th class="py-2.5 px-3">विद्यार्थ्याचे नाव</th>
                  <th class="py-2.5 px-3">पालकांचे नाव</th>
                  <th class="py-2.5 px-3">परीक्षा</th>
                  <th class="py-2.5 px-3">निकाल</th>
                  <th class="py-2.5 px-3">गुणपत्रिका</th>
                  <th class="py-2.5 px-3">भेटवस्तू</th>
                  <th class="py-2.5 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody>
                ${rows.length === 0 ? `<tr><td colspan="8" class="py-6 text-center text-xs text-gray-500">अद्याप विद्यार्थी नोंदवलेले नाहीत.</td></tr>` : rows.map((r, i) => `
                  <tr class="border-b border-gray-100">
                    <td class="py-2.5 px-3 text-gray-500">${i + 1}</td>
                    <td class="py-2.5 px-3 font-medium">
                      <div>${esc(r.name)} ${r.submittedByRole === 'member' ? `<span class="ml-1 px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">सदस्य नोंद</span>` : ''}</div>
                      ${r.mobile ? `<div class="text-[11px] text-gray-500">📱 ${esc(r.mobile)}</div>` : ''}
                    </td>
                    <td class="py-2.5 px-3 text-gray-600">${esc(r.parent || '-')}</td>
                    <td class="py-2.5 px-3">${esc(r.exam)}</td>
                    <td class="py-2.5 px-3 font-semibold">${esc(r.result || '-')}</td>
                    <td class="py-2.5 px-3 space-x-1 whitespace-nowrap">
                      ${canEditStudents
                        ? `<button type="button" onclick="toggleRegField('students', '${r.id}', 'marksheet', 'होय', 'नाही')"
                            class="px-2 py-0.5 text-xs font-semibold rounded border ${r.marksheet === 'होय' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}">
                            ${r.marksheet}
                          </button>`
                        : `<span class="px-2 py-0.5 text-xs font-semibold rounded border ${r.marksheet === 'होय' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}">${r.marksheet}</span>`
                      }
                      ${r.marksheetPhoto ? `<button type="button" onclick="viewStudentMarksheetModal('${r.id}')" class="px-2 py-0.5 text-[11px] font-semibold text-white bg-indigo-600 rounded hover:bg-indigo-700">🖼️ फोटो पहा</button>` : ''}
                    </td>
                    <td class="py-2.5 px-3">
                      ${canEditStudents
                        ? `<button type="button" onclick="toggleRegField('students', '${r.id}', 'gift', 'होय', 'नाही')"
                            class="px-2 py-0.5 text-xs font-semibold rounded border ${r.gift === 'होय' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-700 border-slate-200'}">
                            ${r.gift}
                          </button>`
                        : `<span class="px-2 py-0.5 text-xs font-semibold rounded border ${r.gift === 'होय' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-700 border-slate-200'}">${r.gift}</span>`
                      }
                    </td>
                    <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                      ${canEditStudents
                        ? `<button type="button" onclick="openEditStudentModal('${r.id}')" title="नोंद एडिट करा (Edit)" class="text-navy font-medium hover:underline text-xs">✏️ एडिट</button>
                           <button type="button" onclick="deleteRegItem('students', '${r.id}')" class="text-red-600 hover:underline text-xs" title="नोंद काढा (Delete)">🗑️ काढा</button>`
                        : `<span class="text-[11px] text-gray-400">🔒</span>`
                      }
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          ` : ''}
        </div>
      `;
    }

    function renderSubTabCultural() {
      const rows = state.registrations.cultural;
      const totalMins = rows.reduce((s, r) => s + (Number(r.duration) || 0), 0);
      const canEditCultural = canManageCommitteeSection('cultural');
      const culturalHeadTxt = getCommitteeHeadDisplayText('cultural');
      const maxCulturalLimit = getCulturalMaxLimit();
      return `
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="text-xs font-medium text-navy bg-navy-subtle border border-navy/20 px-3.5 py-2 rounded inline-block">
              एकूण सांस्कृतिक सादरीकरणे: <strong>${rows.length} / ${maxCulturalLimit}</strong> | एकूण कालावधी: <strong>${totalMins} मिनिटे</strong>
            </div>
            ${canEditCultural ? `
            <div class="flex flex-wrap items-center gap-2 p-2 rounded-xl bg-amber-50 border border-amber-300 text-xs">
              <label for="cu-max-limit-input" class="font-bold text-amber-950 whitespace-nowrap">⚙️ कमाल नावे मर्यादा:</label>
              <input id="cu-max-limit-input" type="number" min="1" max="200" value="${maxCulturalLimit}"
                onkeydown="if(event.key==='Enter') saveCulturalMaxLimit()"
                class="w-20 px-2 py-1 text-xs font-bold text-center bg-white border border-amber-400 rounded" />
              <button type="button" onclick="saveCulturalMaxLimit()"
                class="px-3 py-1 text-xs font-bold text-white bg-navy rounded hover:bg-navy-light">
                सेव्ह करा
              </button>
            </div>
            ` : ''}
          </div>

          ${!canEditCultural ? `
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-800">
            🔒 <strong>सांस्कृतिक यादी अधिकार (View Only):</strong> या यादीत नाव जोडणे, एडिट किंवा डिलीट करण्याचे अधिकार फक्त जबाबदार कार्यकर्त्याकडे (किंवा अध्यक्षांकडे) आहेत — <strong>${esc(culturalHeadTxt)}</strong>
          </div>
          ` : `
          <div class="p-4 rounded border border-gray-200 bg-gray-50 space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <input id="cu-name" type="text" placeholder="कलाकार / ग्रुपचे नाव *" onkeydown="if(event.key==='Enter') addCultural()" class="lg:col-span-2 px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <select id="cu-type" onchange="toggleCulturalDanceFields(this.value, 'cu-dance-fields')" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                <option value="नृत्य">नृत्य (Dance)</option>
                <option value="गाणे">गाणे (Song)</option>
                <option value="नाटिका">नाटिका (Skit)</option>
                <option value="इतर">इतर (Other)</option>
              </select>
              <input id="cu-dur" type="number" min="1" value="5" placeholder="वेळ (मिनिटे)" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="cu-contact" type="tel" placeholder="संपर्क क्रमांक" onkeydown="if(event.key==='Enter') addCultural()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <button type="button" onclick="addCultural()" class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">+ जोडा</button>
            </div>

            <!-- Dance-specific Song Name & Audio File Upload -->
            <div id="cu-dance-fields" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5 border-t border-gray-200">
              <div>
                <label class="block text-[11px] font-semibold text-navy mb-1">नृत्यासाठी गाण्याचे नाव (Song Name)</label>
                <input id="cu-song-name" type="text" placeholder="उदा. झिंगाट / कोळीगीत मिक्स..." onkeydown="if(event.key==='Enter') addCultural()" class="w-full px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-navy mb-1">गाण्याची ऑडिओ फाईल अपलोड (MP3 / Audio)</label>
                <input id="cu-song-file" type="file" accept="audio/*" class="w-full px-2 py-1.5 text-xs bg-white border border-gray-300 rounded file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-navy-subtle file:text-navy hover:file:bg-navy hover:file:text-white" />
              </div>
            </div>
          </div>
          `}

          ${renderShowListButton('cultural', rows.length, 'सांस्कृतिक यादी पहा (Show List)')}
          ${regListExpanded.cultural ? `
          <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto border border-gray-200 rounded">
            <table class="w-full text-left border-collapse text-xs sm:text-sm">
              <thead class="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                <tr>
                  <th class="py-2.5 px-3">क्रम</th>
                  <th class="py-2.5 px-3">कलाकार / ग्रुप</th>
                  <th class="py-2.5 px-3">प्रकार</th>
                  <th class="py-2.5 px-3">गाणे व ऑडिओ फाईल</th>
                  <th class="py-2.5 px-3">वेळ</th>
                  <th class="py-2.5 px-3">ट्रॅक तयार</th>
                  <th class="py-2.5 px-3">संपर्क</th>
                  <th class="py-2.5 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody>
                ${rows.length === 0 ? `<tr><td colspan="8" class="py-6 text-center text-xs text-gray-500">अद्याप सांस्कृतिक कार्यक्रम नोंदवलेले नाहीत.</td></tr>` : rows.map((r, i) => {
                  const isPlaying = currentPlayingCulturalId === r.id;
                  const songCell = r.type === 'नृत्य'
                    ? `<div class="space-y-1">
                         <div class="text-xs font-medium text-gray-800">${esc(r.songName || '-')}</div>
                         ${r.hasSongFile
                           ? `<div class="flex flex-wrap items-center gap-1.5">
                                <button type="button" onclick="togglePlayCulturalSong('${r.id}')" class="px-2 py-0.5 text-[11px] font-semibold rounded ${isPlaying ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white hover:bg-emerald-700'}">
                                  ${isPlaying ? '⏹ थांबवा' : '▶ प्ले करा'}
                                </button>
                                <button type="button" onclick="downloadCulturalSong('${r.id}')" class="px-2 py-0.5 text-[11px] font-medium text-navy bg-navy-subtle border border-navy/20 rounded hover:bg-navy hover:text-white" title="${esc(r.songFileName || 'Audio')}">
                                  ⬇ डाउनलोड
                                </button>
                              </div>`
                           : `<span class="text-[11px] text-amber-700">फाईल बाकी</span>`
                         }
                       </div>`
                    : `<span class="text-xs text-gray-400">—</span>`;
                  return `
                  <tr class="border-b border-gray-100">
                    <td class="py-2.5 px-3 text-gray-500 whitespace-nowrap">
                      <div class="inline-flex items-center gap-1">
                        <span class="font-semibold text-navy w-4 text-center">${i + 1}</span>
                        ${canEditCultural ? `
                        <div class="flex flex-col gap-0.5">
                          <button type="button" onclick="moveCulturalItem(${i}, -1)" ${i === 0 ? 'disabled' : ''} title="वर घ्या (Move Up)"
                            class="px-1 py-0.5 text-[9px] leading-none rounded border border-gray-300 bg-white text-gray-700 hover:bg-navy hover:text-white disabled:opacity-30 disabled:cursor-not-allowed">▲</button>
                          <button type="button" onclick="moveCulturalItem(${i}, 1)" ${i === rows.length - 1 ? 'disabled' : ''} title="खाली घ्या (Move Down)"
                            class="px-1 py-0.5 text-[9px] leading-none rounded border border-gray-300 bg-white text-gray-700 hover:bg-navy hover:text-white disabled:opacity-30 disabled:cursor-not-allowed">▼</button>
                        </div>` : ''}
                      </div>
                    </td>
                    <td class="py-2.5 px-3 font-medium">
                      <div>${esc(r.name)} ${r.submittedByRole === 'member' ? `<span class="ml-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded">सदस्य नोंद</span>` : ''}</div>
                      ${r.participants ? `<div class="text-[11px] text-gray-500">👥 ${esc(r.participants)}</div>` : ''}
                    </td>
                    <td class="py-2.5 px-3">${esc(r.type)}</td>
                    <td class="py-2.5 px-3 min-w-[170px]">${songCell}</td>
                    <td class="py-2.5 px-3 whitespace-nowrap">${r.duration} मिनिटे</td>
                    <td class="py-2.5 px-3">
                      ${canEditCultural
                        ? `<button type="button" onclick="toggleRegField('cultural', '${r.id}', 'ready', 'होय', 'नाही')"
                            class="px-2 py-0.5 text-xs font-semibold rounded border ${r.ready === 'होय' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}">
                            ${r.ready}
                          </button>`
                        : `<span class="px-2 py-0.5 text-xs font-semibold rounded border ${r.ready === 'होय' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}">${r.ready}</span>`
                      }
                    </td>
                    <td class="py-2.5 px-3 text-gray-600">${esc(r.contact || '-')}</td>
                    <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                      ${canEditCultural
                        ? `<button type="button" onclick="openEditCulturalModal('${r.id}')" title="नोंद एडिट करा (Edit)" class="text-navy font-medium hover:underline text-xs">✏️ एडिट</button>
                           <button type="button" onclick="deleteRegItem('cultural', '${r.id}')" class="text-red-600 hover:underline text-xs" title="नोंद काढा (Delete)">🗑️ काढा</button>`
                        : `<span class="text-[11px] text-gray-400">🔒</span>`
                      }
                    </td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          </div>
          ` : ''}
        </div>
      `;
    }

    function renderSubTabSweetDonors() {
      const rows = state.registrations.sweetDonors;
      return `
        <div class="space-y-4">
          <div class="p-4 rounded border border-gray-200 bg-gray-50 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input id="sd-name" type="text" placeholder="देणगीदाराचे नाव (बॅनरसाठी अचूक नाव) *" onkeydown="if(event.key==='Enter') addSweetDonor()" class="sm:col-span-2 px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
            <input id="sd-item" type="text" placeholder="रक्कम / मिठाई तपशील" onkeydown="if(event.key==='Enter') addSweetDonor()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
            <button type="button" onclick="addSweetDonor()" class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">+ देणगीदार जोडा</button>
          </div>

          ${renderShowListButton('sweetDonors', rows.length, 'स्वीट बॅनर यादी पहा (Show List)')}
          ${regListExpanded.sweetDonors ? `
          <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto border border-gray-200 rounded">
            <table class="w-full text-left border-collapse text-xs sm:text-sm">
              <thead class="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                <tr>
                  <th class="py-2.5 px-3">#</th>
                  <th class="py-2.5 px-3">देणगीदाराचे नाव</th>
                  <th class="py-2.5 px-3">रक्कम / तपशील</th>
                  <th class="py-2.5 px-3">बॅनर नाव तपासले का?</th>
                  <th class="py-2.5 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody>
                ${rows.length === 0 ? `<tr><td colspan="5" class="py-6 text-center text-xs text-gray-500">अद्याप स्वीट देणगीदार नोंदवलेले नाहीत.</td></tr>` : rows.map((r, i) => `
                  <tr class="border-b border-gray-100">
                    <td class="py-2.5 px-3 text-gray-500">${i + 1}</td>
                    <td class="py-2.5 px-3 font-medium">${esc(r.name)}</td>
                    <td class="py-2.5 px-3 text-gray-600">${esc(r.item || '-')}</td>
                    <td class="py-2.5 px-3">
                      <button type="button" onclick="toggleRegField('sweetDonors', '${r.id}', 'checked', 'होय', 'नाही')"
                        class="px-2 py-0.5 text-xs font-semibold rounded border ${r.checked === 'होय' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}">
                        ${r.checked}
                      </button>
                    </td>
                    <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                      <button type="button" onclick="openEditSweetDonorModal('${r.id}')" title="नोंद एडिट करा (Edit)" class="text-navy font-medium hover:underline text-xs">✏️ एडिट</button>
                      <button type="button" onclick="deleteRegItem('sweetDonors', '${r.id}')" class="text-red-600 hover:underline text-xs" title="नोंद काढा (Delete)">🗑️ काढा</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          ` : ''}
        </div>
      `;
    }

    let showHonouredSeniorsArchive = false;

    function toggleShowHonouredSeniorsArchive() {
      showHonouredSeniorsArchive = !showHonouredSeniorsArchive;
      renderAll();
    }

    function parseSeniorAgeNum(val) {
      const ascii = typeof toAsciiDigits === 'function' ? toAsciiDigits(val) : String(val || '');
      const m = ascii.match(/(\d+(?:\.\d+)?)/);
      return m ? parseFloat(m[1]) : NaN;
    }

    function getAutoAndManualSeniorCitizens() {
      if (!state.honouredSeniorKeys || typeof state.honouredSeniorKeys !== 'object') {
        state.honouredSeniorKeys = {};
      }
      if (!Array.isArray(state.registrations.seniorCitizens)) {
        state.registrations.seniorCitizens = [];
      }

      const combined = [];
      const profiles = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];

      profiles.forEach(p => {
        const headAge = parseSeniorAgeNum(p.age);
        const loc = [p.gav, p.taluka].filter(Boolean).join(', ');
        if (!isNaN(headAge) && headAge >= 70 && p.fullName) {
          const key = `AUTO_MP_${p.id}_HEAD`;
          const rec = state.honouredSeniorKeys[key];
          combined.push({
            key,
            source: 'memberForm',
            name: p.fullName,
            age: headAge,
            gav: loc || p.area || '-',
            mobile: p.mobile || '-',
            notes: 'कुटुंब प्रमुख (सदस्य फॉर्ममधून ऑटो-फिल्टर)',
            honoured: !!(rec && rec.honoured),
            honouredBy: rec?.honouredBy || '',
            honouredAt: rec?.honouredAt || ''
          });
        }
        if (Array.isArray(p.familyMembers)) {
          p.familyMembers.forEach((fm, idx) => {
            const fmAge = parseSeniorAgeNum(fm.age);
            if (!isNaN(fmAge) && fmAge >= 70 && fm.name) {
              const key = `AUTO_MP_${p.id}_FM_${idx}`;
              const rec = state.honouredSeniorKeys[key];
              const fmLoc = [fm.gav || p.gav, fm.taluka || p.taluka].filter(Boolean).join(', ');
              combined.push({
                key,
                source: 'memberForm',
                name: fm.name,
                age: fmAge,
                gav: fmLoc || p.area || '-',
                mobile: fm.mobile || p.mobile || '-',
                notes: `${fm.relation ? fm.relation + ' — ' : ''}कुटुंब: ${p.fullName || '-'} (ऑटो-फिल्टर)`,
                honoured: !!(rec && rec.honoured),
                honouredBy: rec?.honouredBy || '',
                honouredAt: rec?.honouredAt || ''
              });
            }
          });
        }
      });

      state.registrations.seniorCitizens.forEach(r => {
        const isHon = r.honoured === 'होय';
        combined.push({
          key: `MANUAL_${r.id}`,
          manualId: r.id,
          source: 'manual',
          name: r.name,
          age: r.age || '-',
          gav: r.gav || '-',
          mobile: r.mobile || '-',
          notes: r.notes || '-',
          honoured: isHon,
          honouredBy: r.honouredBy || '',
          honouredAt: r.honouredAt || ''
        });
      });

      const pending = combined.filter(x => !x.honoured);
      const honoured = combined.filter(x => x.honoured);
      return { all: combined, pending, honoured };
    }

    function markSeniorCitizenHonoured(key, manualId, isHonoured) {
      if (!canManageCommitteeSection('seniors')) {
        showToast(`फक्त वरिष्ठ नागरिक समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) बदल करू शकतात: ${getCommitteeHeadDisplayText('seniors')}`, true);
        return;
      }
      const actor = userSession.name || userSession.role || 'Staff';
      const nowStr = new Date().toLocaleString('mr-IN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

      if (manualId) {
        const item = (state.registrations.seniorCitizens || []).find(x => x.id === manualId);
        if (item) {
          item.honoured = isHonoured ? 'होय' : 'नाही';
          item.honouredBy = isHonoured ? actor : '';
          item.honouredAt = isHonoured ? nowStr : '';
          item.updatedAt = Date.now();
        }
      } else {
        if (!state.honouredSeniorKeys || typeof state.honouredSeniorKeys !== 'object') {
          state.honouredSeniorKeys = {};
        }
        if (isHonoured) {
          state.honouredSeniorKeys[key] = { honoured: true, honouredBy: actor, honouredAt: nowStr };
        } else {
          delete state.honouredSeniorKeys[key];
        }
      }

      saveState();
      renderAll();
      showToast(isHonoured ? '✔ सन्मान पूर्ण नोंदवला — नाव यादीतून आपोआप काढले गेले!' : '↩ नाव पुन्हा बाकी यादीत आणले गेले.');
    }

    function renderSubTabSeniorCitizens() {
      const { all, pending, honoured } = getAutoAndManualSeniorCitizens();
      const canEditSeniors = canManageCommitteeSection('seniors');
      const seniorsHeadTxt = getCommitteeHeadDisplayText('seniors');

      return `
        <div class="space-y-4">
          ${!canEditSeniors ? `
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-300 text-xs text-slate-800">
            🔒 <strong>वरिष्ठ नागरिक यादी अधिकार (View Only):</strong> या यादीत नाव जोडणे, एडिट, सन्मान नोंद किंवा डिलीट करण्याचे अधिकार फक्त जबाबदार कार्यकर्त्याकडे (किंवा अध्यक्षांकडे) आहेत — <strong>${esc(seniorsHeadTxt)}</strong>
          </div>
          ` : ''}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs font-medium text-navy bg-navy-subtle border border-navy/20 px-3.5 py-2 rounded">
              ७०+ वर्षे वरिष्ठ नागरिक (सत्कार बाकी): <strong class="text-amber-800">${pending.length}</strong> • सन्मान पूर्ण (यादीतून काढलेले): <strong class="text-emerald-700">${honoured.length}</strong> • एकूण: <strong>${all.length}</strong>
            </div>
            <button type="button" onclick="toggleShowHonouredSeniorsArchive()"
              class="px-3 py-1.5 text-xs font-semibold rounded-full border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100">
              ${showHonouredSeniorsArchive ? '✕ सन्मान झालेले लपवा' : `✔ सन्मान झालेले पहा (${honoured.length})`}
            </button>
          </div>

          <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
            ℹ️ <strong>ऑटो-फिल्टर नियम:</strong> सदस्य नोंदणी फॉर्ममधून <strong>७० वर्षांवरील सर्व वरिष्ठ नागरिकांची नावे</strong> येथे आपोआप दिसतात. कोणाचाही <strong>"✔ सन्मान झाला"</strong> असे मार्क करताच त्यांचे नाव या मुख्य यादीतून आपोआप निघून जाईल.
          </div>

          <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
          <div class="overflow-x-auto border border-gray-200 rounded">
            <table class="w-full text-left border-collapse text-xs sm:text-sm">
              <thead class="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                <tr>
                  <th class="py-2.5 px-3">#</th>
                  <th class="py-2.5 px-3">वरिष्ठ नागरिकाचे नाव (७०+ वर्षे)</th>
                  <th class="py-2.5 px-3">वय</th>
                  <th class="py-2.5 px-3">मूळ गाव / तालुका</th>
                  <th class="py-2.5 px-3">मोबाईल</th>
                  <th class="py-2.5 px-3">तपशील</th>
                  <th class="py-2.5 px-3 text-right">सन्मान स्थिती (Action)</th>
                </tr>
              </thead>
              <tbody>
                ${pending.length === 0
                  ? `<tr><td colspan="7" class="py-6 text-center text-xs text-emerald-700 font-semibold">✔ सध्या सत्कार बाकी असलेले कोणतेही ७०+ वरिष्ठ नागरिक नाहीत.</td></tr>`
                  : pending.map((r, i) => `
                    <tr class="border-b border-gray-100">
                      <td class="py-2.5 px-3 text-gray-500">${i + 1}</td>
                      <td class="py-2.5 px-3 font-bold text-navy">
                        ${esc(r.name)}
                        ${r.source === 'memberForm' ? `<span class="ml-1 px-1.5 py-0.5 text-[10px] font-semibold bg-navy-subtle text-navy rounded">ऑटो ७०+</span>` : ''}
                      </td>
                      <td class="py-2.5 px-3 font-semibold">${esc(r.age)} वर्षे</td>
                      <td class="py-2.5 px-3 text-gray-600">${esc(r.gav)}</td>
                      <td class="py-2.5 px-3 text-gray-600">${esc(r.mobile)}</td>
                      <td class="py-2.5 px-3 text-[11px] text-gray-600">${esc(r.notes)}</td>
                      <td class="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                        ${canEditSeniors
                          ? `<button type="button" onclick="markSeniorCitizenHonoured('${r.key}', '${r.manualId || ''}', true)"
                               class="px-3 py-1 text-xs font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 shadow-xs">
                               ✔ सन्मान झाला
                             </button>
                             ${r.manualId ? `<button type="button" onclick="openEditSeniorCitizenModal('${r.manualId}')" class="text-navy font-medium hover:underline text-xs" title="एडिट">✏️</button>` : ''}
                             ${r.manualId ? `<button type="button" onclick="deleteRegItem('seniorCitizens', '${r.manualId}')" class="text-red-600 hover:underline text-xs" title="काढा">🗑️</button>` : ''}`
                          : `<span class="text-[11px] text-gray-400">🔒 View Only</span>`
                        }
                      </td>
                    </tr>
                  `).join('')
                }
              </tbody>
            </table>
          </div>

          ${showHonouredSeniorsArchive ? `
          <div class="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-2">
            <div class="text-xs font-bold text-emerald-900">✔ सन्मान पूर्ण झालेले वरिष्ठ नागरिक (${honoured.length}) — मुख्य यादीतून काढलेले</div>
            ${honoured.length === 0
              ? `<div class="text-xs text-gray-500">अद्याप कोणाचाही सन्मान पूर्ण मार्क केलेला नाही.</div>`
              : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  ${honoured.map((r, i) => `
                    <div class="p-2.5 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2">
                      <div class="min-w-0">
                        <div class="font-bold text-emerald-900 truncate">${i + 1}. ${esc(r.name)} (${esc(r.age)} वर्षे)</div>
                        <div class="text-[11px] text-gray-500">नोंद: ${esc(r.honouredBy || '-')} • ${esc(r.honouredAt || '')}</div>
                      </div>
                      ${canEditSeniors
                        ? `<button type="button" onclick="markSeniorCitizenHonoured('${r.key}', '${r.manualId || ''}', false)"
                             class="px-2 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 shrink-0">
                             ↩ पुन्हा बाकी करा
                           </button>`
                        : `<span class="text-[11px] text-emerald-700 font-semibold shrink-0">✔ पूर्ण</span>`
                      }
                    </div>
                  `).join('')}
                </div>`
            }
          </div>
          ` : ''}

          ${canEditSeniors ? `
          <div class="p-4 rounded border border-gray-200 bg-gray-50 space-y-3">
            <div class="text-xs font-bold text-navy">+ अतिरिक्त वरिष्ठ नागरिक मॅन्युअली जोडा (Manual Entry — पर्यायी)</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <input id="sc-name" type="text" placeholder="वरिष्ठ नागरिकाचे पूर्ण नाव *"
                onkeydown="if(event.key==='Enter') addSeniorCitizen()"
                class="lg:col-span-2 px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="sc-age" type="number" min="70" max="120" placeholder="वय (उदा. 75)"
                onkeydown="if(event.key==='Enter') addSeniorCitizen()"
                class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="sc-gav" type="text" placeholder="मूळ गाव / तालुका"
                onkeydown="if(event.key==='Enter') addSeniorCitizen()"
                class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="sc-mobile" type="tel" placeholder="मोबाईल क्रमांक"
                onkeydown="if(event.key==='Enter') addSeniorCitizen()"
                class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <select id="sc-honoured" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded">
                <option value="नाही">सत्कार स्थिती: बाकी</option>
                <option value="होय">सत्कार स्थिती: पूर्ण</option>
              </select>
              <input id="sc-notes" type="text" placeholder="विशेष परिचय / सन्मान तपशील (पर्यायी)"
                onkeydown="if(event.key==='Enter') addSeniorCitizen()"
                class="sm:col-span-2 lg:col-span-4 px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <button type="button" onclick="addSeniorCitizen()"
                class="sm:col-span-2 px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">
                + वरिष्ठ नागरिक जोडा
              </button>
            </div>
          </div>
          ` : ''}
        </div>
      `;
    }
    let addingVarganiInProgress = false;
    async function addVargani() {
      if (addingVarganiInProgress) return;
      const name = requireInput('v-name', 'सदस्याचे नाव');
      if (!name) return;
      const status = document.getElementById('v-status').value;
      if (status !== 'Paid') {
        showToast("स्थिती 'भरले' निवडा — फक्त 'भरले' निवडल्यावरच वर्गणी सेव्ह होईल", true);
        document.getElementById('v-status')?.focus();
        return;
      }
      const receiverName = requireInput('v-receiver', 'स्वीकारणाऱ्याचे नाव (Receiver)');
      if (!receiverName) return;

      const mobile = document.getElementById('v-mobile').value.trim();
      const varganiAmount = Math.max(0, Number(document.getElementById('v-amount').value) || 0);
      const extraHaldiPasses = Math.max(0, Math.floor(Number(document.getElementById('v-extra-passes').value) || 0));
      const haldiAmount = extraHaldiPasses * EXTRA_HALDI_PASS_RATE;
      const totalAmount = varganiAmount + haldiAmount;
      const familyCount = Math.max(1, Number(document.getElementById('v-family').value) || 1);
      const mode = document.getElementById('v-mode').value;
      const manualReceipt = document.getElementById('v-receipt').value.trim();

      if (mode === 'UPI' && !varganiReceiptUploadData) {
        showToast('UPI पेमेंटची पावती (Screenshot/Photo) अपलोड करणे अनिवार्य आहे!', true);
        document.getElementById('v-upi-receipt-file')?.focus();
        return;
      }

      addingVarganiInProgress = true;
      const btn = document.getElementById('btn-add-vargani');
      if (btn) { btn.disabled = true; btn.textContent = 'युनिक पावती क्रमांक तपासत आहे...'; }

      try {
        // Pull latest Drive records first so multiple karyakartas never get the same receipt/pass number
        await fetchLatestFromDriveBeforeCreate();

        // Duplicate Warning check (mobile or exact name)
        const normNewMob = normMobile10(mobile);
        const dupV = (state.registrations.vargani || []).find(v =>
          (normNewMob && normNewMob.length === 10 && normMobile10(v.mobile) === normNewMob) ||
          String(v.name || '').trim().toLowerCase() === name.toLowerCase()
        );
        if (dupV && !window._confirmDupVarganiBypass) {
          window._confirmDupVarganiBypass = true;
          openConfirmModal(
            '⚠️ डुप्लिकेट वर्गणी तपासणी (Duplicate Alert)',
            `"${dupV.name}" (${dupV.mobile || 'मोबाईल नाही'}, पावती: ${dupV.receiptNo || '-'}) यांची वर्गणी आधीच नोंदवलेली आहे. तरीही नवीन नोंद सेव्ह करायची का?`,
            () => {
              addVargani();
            }
          );
          return;
        }
        window._confirmDupVarganiBypass = false;

        let receiptNo = manualReceipt;
        if (receiptNo) {
          if (isReceiptNoTaken(receiptNo, null)) {
            showToast(`पावती क्र. '${receiptNo}' आधीच वापरला गेला आहे! कृपया रिकामा सोडा (Auto Unique होईल).`, true);
            const rInp = document.getElementById('v-receipt');
            if (rInp) rInp.focus();
            return;
          }
        } else {
          receiptNo = getNextVarganiReceiptNo();
        }

        const nowTs = Date.now();
        const newRecord = {
          id: uid('V'),
          name,
          mobile,
          receiptNo,
          varganiAmount,
          extraHaldiPasses,
          haldiAmount,
          amount: totalAmount,
          familyCount,
          mode,
          paymentReceiptImg: mode === 'UPI' ? varganiReceiptUploadData : '',
          status,
          receiverName,
          date: new Date().toLocaleDateString('mr-IN'),
          isoDate: new Date().toISOString().slice(0, 10),
          createdAt: nowTs,
          updatedAt: nowTs
        };

        if (!state.registrations || typeof state.registrations !== 'object') state.registrations = {};
        if (!Array.isArray(state.registrations.vargani)) state.registrations.vargani = [];
        ensurePassCodesForRecord(newRecord);
        state.registrations.vargani.push(newRecord);
        varganiReceiptUploadData = '';
        varganiFormOpen = false;
        varganiSearchQuery = '';
        window.varganiStatusFilter = 'ALL';
        if (typeof regListExpanded === 'object' && regListExpanded) regListExpanded.vargani = true;
        recordUsedNumbersFromState();
        try {
          appendAuditLog('CREATE', 'Vargani', `वर्गणी पावती ${receiptNo}: ${name} — ${formatINR(totalAmount)} (${mode})`);
        } catch (auditErr) {}
        saveState();
        renderAll();
        showToast(status === 'Paid'
          ? `✔ युनिक पावती (${receiptNo}) व हळदीकुंकू पास तयार झाले`
          : `✔ युनिक पावती (${receiptNo}) नोंदवली गेली`);
        try { openReceiptModal(newRecord.id); } catch (modalErr) {}
      } catch (err) {
        console.error('addVargani error:', err);
        showToast('वर्गणी सेव्ह करताना त्रुटी आली: ' + (err && err.message ? err.message : 'पुन्हा प्रयत्न करा'), true);
      } finally {
        addingVarganiInProgress = false;
        const b = document.getElementById('btn-add-vargani');
        if (b) { b.disabled = false; b.textContent = 'सेव्ह करा व पावती काढा'; }
      }
    }

    // ==================== OFFICIAL RECEIPT GENERATOR ====================
    function buildReceiptHTML(record) {
      const parts = getVarganiParts(record);
      const recDate = record.date || new Date().toLocaleDateString('mr-IN');
      const statusText = record.status === 'Paid' ? 'भरले (Paid)' : 'बाकी (Pending)';

      return `
        <div class="border-2 border-navy rounded-md p-5 bg-white text-gray-900 relative overflow-hidden">
          <div class="h-1.5 royal-bar -mx-5 -mt-5 mb-4"></div>
          <div class="flex items-center gap-3 border-b-2 border-gold/60 pb-3 mb-4">
            <img src="${OFFICIAL_LOGO_URL}" alt="अधिकृत लोगो" class="w-14 h-14 object-contain shrink-0" />
            <div class="flex-1 text-center sm:text-left">
              <div class="text-[10px] font-bold tracking-wider uppercase text-bhagwa-dark">॥ जय शिवाजी ॥ • अधिकृत पावती / OFFICIAL RECEIPT</div>
              <h2 class="text-base sm:text-lg font-bold text-navy mt-0.5">${esc((state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust')}</h2>
              <div class="text-[11px] font-bold text-gray-800 mt-0.5">Trust Reg. No.: ${esc((state.trustDetails && state.trustDetails.regNo) || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc((state.trustDetails && state.trustDetails.societyRegNo) || 'F/23245/Ahmedabad')} (Dt. ${esc((state.trustDetails && state.trustDetails.societyRegDate) || '30/10/2026')})${state.trustDetails && state.trustDetails.panNo ? ' | PAN: ' + esc(state.trustDetails.panNo) : ''}</div>
              <div class="text-[11px] font-medium text-gray-700 mt-0.5">${esc(getActiveSammelan().title)} • ${esc(getActiveSammelan().eventDate)} • ${esc(getActiveSammelan().venue)}</div>
            </div>
          </div>

          <div class="flex justify-between items-center text-xs mb-4 bg-navy-subtle px-3 py-2 rounded border border-navy/15">
            <div><span class="text-gray-600">पावती क्र.:</span> <strong class="font-mono text-navy">${esc(record.receiptNo || '-')}</strong></div>
            <div><span class="text-gray-600">दिनांक:</span> <strong>${esc(recDate)}</strong></div>
          </div>

          <div class="grid grid-cols-2 gap-y-2 gap-x-4 text-xs mb-4">
            <div>
              <span class="text-gray-500 block">सदस्याचे नाव:</span>
              <span class="font-bold text-sm text-gray-900">${esc(record.name)}</span>
            </div>
            <div>
              <span class="text-gray-500 block">मोबाईल क्रमांक:</span>
              <span class="font-semibold text-gray-800">${esc(record.mobile || '-')}</span>
            </div>
            <div>
              <span class="text-gray-500 block">कुटुंबातील व्यक्ती (Headcount):</span>
              <span class="font-semibold text-gray-800">${record.familyCount} व्यक्ती</span>
            </div>
            <div>
              <span class="text-gray-500 block">माध्यम व स्थिती:</span>
              <span class="font-semibold text-gray-800">${esc(record.mode)} — ${statusText}</span>
            </div>
          </div>

          <table class="w-full text-xs border-collapse border border-gray-300 mb-4">
            <thead class="bg-gray-100 text-gray-700">
              <tr>
                <th class="border border-gray-300 py-2 px-3 text-left">तपशील (Particulars)</th>
                <th class="border border-gray-300 py-2 px-3 text-right w-32">रक्कम (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="border border-gray-300 py-2 px-3">१. वार्षिक संमेलन वर्गणी (Vargani)</td>
                <td class="border border-gray-300 py-2 px-3 text-right font-medium">${formatINR(parts.varganiAmt)}</td>
              </tr>
              <tr>
                <td class="border border-gray-300 py-2 px-3">२. हळदीकुंकू प्रवेश पास — १ (वर्गणीत समाविष्ट)</td>
                <td class="border border-gray-300 py-2 px-3 text-right font-medium text-navy">समाविष्ट (Complimentary)</td>
              </tr>
              ${parts.extraPasses > 0 ? `
              <tr>
                <td class="border border-gray-300 py-2 px-3">३. अतिरिक्त हळदीकुंकू पास (${parts.extraPasses} × ₹${EXTRA_HALDI_PASS_RATE})</td>
                <td class="border border-gray-300 py-2 px-3 text-right font-medium">${formatINR(parts.haldiAmt)}</td>
              </tr>` : ''}
              <tr class="bg-navy-subtle font-bold text-navy text-sm">
                <td class="border border-gray-300 py-2.5 px-3">एकूण रक्कम (Total Amount)</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right">${formatINR(parts.totalAmt)}</td>
              </tr>
            </tbody>
          </table>

          <div class="text-xs bg-gray-50 border border-gray-200 rounded px-3 py-2 mb-4 flex items-center justify-between">
            <span>एकूण हळदीकुंकू पास: <strong>${parts.totalPasses} पास</strong> (${parts.extraPasses > 0 ? `१ समाविष्ट + ${parts.extraPasses} अतिरिक्त` : '१ वर्गणीत समाविष्ट'})</span>
            <span class="font-semibold ${record.status === 'Paid' ? 'text-emerald-700' : 'text-amber-700'}">
              ${record.status === 'Paid' ? 'पास तयार (Issued)' : 'पेमेंट बाकी'}
            </span>
          </div>

          <div class="flex items-end justify-between pt-3 border-t border-dashed border-gray-300 text-xs">
            <div class="text-[11px] text-gray-500 max-w-[55%]">
              धन्यवाद! संमेलनाच्या दिवशी नोंदणी डेस्कवर ही पावती सोबत ठेवावी.
            </div>
            <div class="text-right">
              <div class="text-[11px] text-gray-500">स्वीकारणाऱ्याचे नाव (Receiver):</div>
              <div class="text-sm font-bold text-navy mt-0.5">${esc(record.receiverName || '-')}</div>
              <div class="text-[10px] text-gray-400 mt-2">अधिकृत स्वाक्षरी / डिजिटल पावती</div>
            </div>
          </div>
        </div>
      `;
    }

    function openReceiptModal(varganiId) {
      if (isMemberRole() && isActiveSammelanLocked()) {
        showToast('हे संमेलन पूर्ण झाले आहे. पावती पाहणे/डाउनलोड बंद केले आहे.', true);
        return;
      }
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;

      const parts = getVarganiParts(record);
      document.getElementById('receipt-modal-body').innerHTML = buildReceiptHTML(record);
      document.getElementById('receipt-print-btn').onclick = () => printSingleReceipt(varganiId);
      document.getElementById('receipt-img-btn').onclick = () => downloadReceiptImage(varganiId);
      const recWaBtn = document.getElementById('receipt-whatsapp-btn');
      const recInvBtn = document.getElementById('receipt-invite-whatsapp-btn');
      const recWaWrap = recWaBtn ? recWaBtn.parentElement : null;
      const canSendWa = !isMemberRole();
      if (recWaWrap) recWaWrap.classList.toggle('hidden', !canSendWa);
      if (canSendWa) {
        recWaBtn.textContent = '१. पावती + पास पाठवा (WhatsApp)';
        recWaBtn.onclick = () => sendWhatsAppReceiptAndPass(varganiId);
        recInvBtn.classList.remove('hidden');
        recInvBtn.onclick = () => sendWhatsAppInvitation(varganiId);
      } else {
        recWaBtn.onclick = null;
        recInvBtn.onclick = null;
      }

      const haldiBtn = document.getElementById('receipt-open-haldi-btn');
      if (record.status === 'Paid') {
        haldiBtn.textContent = `हळदीकुंकू पास पहा (${parts.totalPasses}) →`;
        haldiBtn.classList.remove('hidden');
        haldiBtn.onclick = () => {
          closeReceiptModal();
          openHaldiPassModal(varganiId);
        };
      } else {
        haldiBtn.classList.add('hidden');
      }

      const modal = document.getElementById('receipt-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeReceiptModal() {
      const modal = document.getElementById('receipt-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function printSingleReceipt(varganiId) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;

      printMode = 'receipt';
      const printEl = document.getElementById('print-report-container');
      printEl.innerHTML = `<div class="max-w-lg mx-auto mt-4">${buildReceiptHTML(record)}</div>`;
      window.print();
    }

    // ==================== SEPARATE HALDI KUNKU PASS GENERATOR (WITH QR & GREEN TICK) ====================
    function generateQRDataURL(text) {
      try {
        if (typeof qrcode === 'function') {
          const qr = qrcode(0, 'M');
          qr.addData(String(text));
          qr.make();
          return qr.createDataURL(4, 2);
        }
      } catch (err) {
        console.error('QR generation error:', err);
      }
      return '';
    }

    const TRUST_UPI_ID = '9033262351@yescred';
    const TRUST_UPI_PAYEE_NAME = 'Sindhudurg Mitra Mandal Trust';
    let varganiReceiptUploadData = '';
    let donationReceiptUploadData = '';

    function buildUpiPaymentQrDataURL(amount, noteText) {
      const cleanAmt = Math.max(0, Number(amount) || 0);
      const params = [
        `pa=${encodeURIComponent(TRUST_UPI_ID)}`,
        `pn=${encodeURIComponent(TRUST_UPI_PAYEE_NAME)}`,
        'cu=INR'
      ];
      if (cleanAmt > 0) params.push(`am=${cleanAmt.toFixed(2)}`);
      if (noteText) params.push(`tn=${encodeURIComponent(String(noteText).slice(0, 50))}`);
      const upiUri = `upi://pay?${params.join('&')}`;
      return generateQRDataURL(upiUri);
    }

    function handlePaymentReceiptFileChange(type, inputEl) {
      const file = inputEl && inputEl.files && inputEl.files[0];
      if (!file) {
        if (type === 'vargani') varganiReceiptUploadData = '';
        else donationReceiptUploadData = '';
        refreshUpiPaymentBox(type);
        return;
      }
      if (file.size > 3 * 1024 * 1024) {
        showToast('कृपया ३ MB पेक्षा लहान पावती इमेज अपलोड करा.', true);
        inputEl.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = function (e) {
        if (type === 'vargani') varganiReceiptUploadData = e.target.result || '';
        else donationReceiptUploadData = e.target.result || '';
        refreshUpiPaymentBox(type);
        showToast('✔ पेमेंट पावती अपलोड झाली!');
      };
      reader.readAsDataURL(file);
    }

    function refreshUpiPaymentBox(type) {
      const isVar = type === 'vargani';
      const modeEl = document.getElementById(isVar ? 'v-mode' : 'don-mode');
      const boxEl = document.getElementById(isVar ? 'v-upi-qr-panel' : 'don-upi-qr-panel');
      if (!modeEl || !boxEl) return;

      const isUpi = modeEl.value === 'UPI';
      boxEl.classList.toggle('hidden', !isUpi);
      if (!isUpi) return;

      let totalAmt = 0;
      if (isVar) {
        const vAmt = Math.max(0, Number(document.getElementById('v-amount')?.value) || 0);
        const ep = Math.max(0, Math.floor(Number(document.getElementById('v-extra-passes')?.value) || 0));
        totalAmt = vAmt + ep * EXTRA_HALDI_PASS_RATE;
      } else {
        totalAmt = Math.max(0, Number(document.getElementById('don-amount')?.value) || 0);
      }

      const qrUrl = buildUpiPaymentQrDataURL(totalAmt, isVar ? `Sammelan ${getActiveSammelan().year} Vargani` : `Sammelan ${getActiveSammelan().year} Donation`);
      const qrImg = document.getElementById(isVar ? 'v-upi-qr-img' : 'don-upi-qr-img');
      const amtLabel = document.getElementById(isVar ? 'v-upi-qr-amt' : 'don-upi-qr-amt');
      const prevEl = document.getElementById(isVar ? 'v-upi-receipt-preview' : 'don-upi-receipt-preview');

      if (qrImg && qrUrl) qrImg.src = qrUrl;
      if (amtLabel) amtLabel.textContent = formatINR(totalAmt);

      const uploadedData = isVar ? varganiReceiptUploadData : donationReceiptUploadData;
      if (prevEl) {
        prevEl.innerHTML = uploadedData
          ? `<div class="mt-2 flex items-center gap-2 text-xs text-emerald-700 font-semibold">
               <img src="${uploadedData}" alt="Uploaded Receipt" class="w-12 h-12 object-cover rounded border border-emerald-300" />
               <span>✔ पेमेंट पावती जोडली गेली आहे</span>
             </div>`
          : `<div class="mt-1 text-[11px] text-red-600 font-semibold">* UPI पेमेंट केल्यानंतर पावतीचा स्क्रीनशॉट/फोटो अपलोड करणे अनिवार्य आहे.</div>`;
      }
    }

    function ensurePassCodesForRecord(record) {
      if (!record) return;
      const parts = getVarganiParts(record);
      if (!Array.isArray(record.passCodes)) {
        record.passCodes = [];
      }
      while (record.passCodes.length < parts.totalPasses) {
        const nextCode = getNextPassCode();
        record.passCodes.push(nextCode);
        if (!Array.isArray(state.usedPassCodes)) state.usedPassCodes = [];
        if (!state.usedPassCodes.includes(nextCode)) state.usedPassCodes.push(nextCode);
      }
    }

    function ensureAllPassCodes() {
      let changed = resolveDuplicateNumbersInState();
      (state.registrations.vargani || []).forEach(r => {
        const parts = getVarganiParts(r);
        if (!Array.isArray(r.passCodes) || r.passCodes.length < parts.totalPasses) {
          ensurePassCodesForRecord(r);
          changed = true;
        }
      });
      recordUsedNumbersFromState();
      if (changed) saveState(false);
    }

    function getPassCode(record, passIndex) {
      ensurePassCodesForRecord(record);
      return record.passCodes[passIndex - 1] || `HK-SMM-2027-${String(passIndex).padStart(4, '0')}`;
    }

    function getPassClaimInfo(record, passIndex) {
      if (!record || !record.laniClaims) return null;
      const info = record.laniClaims[String(passIndex)] || record.laniClaims[passIndex];
      return info && info.claimed ? info : null;
    }

    function getRecordClaimedCount(record) {
      if (!record || record.status !== 'Paid') return 0;
      const parts = getVarganiParts(record);
      let count = 0;
      for (let i = 1; i <= parts.totalPasses; i++) {
        if (getPassClaimInfo(record, i)) count++;
      }
      return count;
    }

    function getLaniStats() {
      let total = 0;
      let claimed = 0;
      state.registrations.vargani.forEach(r => {
        if (r.status === 'Paid') {
          const parts = getVarganiParts(r);
          total += parts.totalPasses;
          claimed += getRecordClaimedCount(r);
        }
      });
      return { total, claimed, pending: Math.max(0, total - claimed) };
    }

    function buildSingleHaldiPassHTML(record, passIndex) {
      const parts = getVarganiParts(record);
      const isComp = (passIndex === 1);
      const passCode = getPassCode(record, passIndex);
      const claimInfo = getPassClaimInfo(record, passIndex);
      const isClaimed = !!claimInfo;
      const qrDataUrl = generateQRDataURL(passCode);

      const badgeClass = isComp
        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
        : 'bg-amber-50 text-amber-900 border-amber-300';
      const badgeLabel = isComp
        ? 'वर्गणीत समाविष्ट (Complimentary Pass)'
        : `अतिरिक्त पास (Extra Pass — ₹${EXTRA_HALDI_PASS_RATE})`;

      const cardBorderClass = isClaimed ? 'border-emerald-600' : 'border-navy';

      return `
        <div class="print-break-inside-avoid border-2 ${cardBorderClass} rounded-md p-4 bg-white text-gray-900 relative overflow-hidden">
          <div class="h-1.5 royal-bar -mx-4 -mt-4 mb-3"></div>
          <div class="flex flex-wrap items-start justify-between gap-2 border-b border-gray-300 pb-2.5 mb-3">
            <div class="flex items-center gap-2.5">
              <img src="${OFFICIAL_LOGO_URL}" alt="अधिकृत लोगो" class="w-11 h-11 object-contain shrink-0" />
              <div>
                <div class="text-[11px] font-bold text-navy">${esc((state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust')} — ${esc(getActiveSammelan().title)}</div>
                <div class="text-[10px] font-bold text-gray-700">Trust Reg. No.: ${esc((state.trustDetails && state.trustDetails.regNo) || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc((state.trustDetails && state.trustDetails.societyRegNo) || 'F/23245/Ahmedabad')} (Dt. ${esc((state.trustDetails && state.trustDetails.societyRegDate) || '30/10/2026')})</div>
                <div class="text-base font-bold text-gray-900 mt-0.5">हळदीकुंकू व लाणी प्रवेश पास (HALDI KUNKU PASS)</div>
              </div>
            </div>
            <div class="text-right">
              <span class="inline-block px-2.5 py-0.5 text-[11px] font-bold rounded border ${badgeClass}">
                ${badgeLabel}
              </span>
              <div class="text-[11px] font-mono font-bold text-navy mt-1">पास क्र.: ${esc(passCode)} (${passIndex}/${parts.totalPasses})</div>
            </div>
          </div>

          <div class="flex flex-wrap items-start justify-between gap-3 sm:gap-4 mb-3">
            <div class="grid grid-cols-2 gap-3 text-xs flex-1">
              <div>
                <span class="text-gray-500 block text-[11px]">सदस्याचे नाव:</span>
                <span class="font-bold text-gray-900 text-sm">${esc(record.name)}</span>
              </div>
              <div>
                <span class="text-gray-500 block text-[11px]">पावती क्र.:</span>
                <span class="font-mono font-semibold text-navy">${esc(record.receiptNo || '-')}</span>
              </div>
              <div>
                <span class="text-gray-500 block text-[11px]">स्वीकारणारे (Receiver):</span>
                <span class="font-semibold text-gray-800">${esc(record.receiverName || '-')}</span>
              </div>
              <div>
                <span class="text-gray-500 block text-[11px]">लाणी स्थिती (Lani Status):</span>
                ${isClaimed
                  ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 mt-0.5 rounded bg-emerald-600 text-white font-bold text-[11px]">
                       <span>✔</span> लाणी मिळाली (Received)
                     </span>
                     <div class="text-[10px] text-emerald-700 mt-0.5">${esc(claimInfo.claimedAt || '')}</div>`
                  : `<span class="inline-flex items-center px-2 py-0.5 mt-0.5 rounded bg-slate-100 text-slate-700 border border-slate-300 font-semibold text-[11px]">
                       लाणी बाकी (QR स्कॅन करा)
                     </span>`
                }
              </div>
            </div>

            <!-- QR CODE BLOCK -->
            <div class="shrink-0 text-center border ${isClaimed ? 'border-emerald-300 bg-emerald-50/40' : 'border-gray-200 bg-white'} rounded p-1.5">
              ${qrDataUrl
                ? `<img src="${qrDataUrl}" alt="QR ${esc(passCode)}" class="w-20 h-20 block mx-auto" />`
                : `<div class="w-20 h-20 flex items-center justify-center text-[10px] text-gray-400 border border-dashed">QR Code</div>`
              }
              <div class="text-[9px] font-mono font-bold text-navy mt-1">${esc(passCode)}</div>
            </div>
          </div>

          ${isClaimed ? `
          <div class="mb-2.5 px-3 py-1.5 rounded bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-semibold flex items-center justify-between">
            <span>✔ या पासवर लाणी वितरित झाली आहे (One-Time QR Used)</span>
            <span class="text-[11px] font-normal">${esc(claimInfo.claimedAt || '')}</span>
          </div>` : ''}

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-dashed border-gray-300 text-[11px] text-gray-600">
            <span><strong>दिनांक:</strong> रविवार, २४/०१/२०२७ | <strong>वेळ:</strong> दुपारी ०१:०० – ०१:३० | <strong>स्थळ:</strong> पालडी हॉल, अहमदाबाद</span>
            <span class="font-semibold text-navy">प्रवेशासाठी १ व्यक्ती • एकदाच स्कॅन</span>
          </div>
        </div>
      `;
    }

    function buildHaldiPassesHTML(record, includePerPassActions = false) {
      if (record.status !== 'Paid') {
        return `
          <div class="p-4 rounded border border-red-200 bg-red-50 text-xs text-red-800">
            पेमेंट अद्याप <strong>बाकी (Pending)</strong> आहे. पेमेंट <strong>भरले (Paid)</strong> केल्यावरच हळदीकुंकू पास तयार होतील.
          </div>
        `;
      }

      const parts = getVarganiParts(record);
      const cards = [];

      for (let i = 1; i <= parts.totalPasses; i++) {
        const cardHtml = buildSingleHaldiPassHTML(record, i);
        const isPassClaimed = !!getPassClaimInfo(record, i);
        const adminLaniBtn = (includePerPassActions && isAdminRole())
          ? (isPassClaimed
              ? `<button type="button" onclick="adminResetLaniConfirm('${record.id}', ${i}, true)" class="px-3 py-1 text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 transition">✎ लाणी स्थिती बदला: बाकी करा</button>`
              : `<button type="button" onclick="adminSetLaniStatus('${record.id}', ${i}, true, true)" class="px-3 py-1 text-[11px] font-semibold text-white bg-emerald-600 rounded hover:bg-emerald-700 transition">✔ लाणी मिळाली नोंदवा (Admin)</button>`)
          : '';
        const actionRow = includePerPassActions ? `
          <div class="no-print mt-2 flex flex-wrap items-center justify-end gap-2">
            ${adminLaniBtn}
            <button type="button" onclick="downloadSingleHaldiPassImage('${record.id}', ${i})" class="px-3 py-1 text-[11px] font-semibold text-navy bg-navy-subtle border border-navy/20 rounded hover:bg-navy hover:text-white transition">
              पास ${i} इमेज सेव्ह (PNG)
            </button>
          </div>
        ` : '';
        cards.push(`<div>${cardHtml}${actionRow}</div>`);
      }

      return cards.join('<div class="my-3 border-t border-dashed border-gray-300"></div>');
    }

    function openHaldiPassModal(varganiId) {
      if (isMemberRole() && isActiveSammelanLocked()) {
        showToast('हे संमेलन पूर्ण झाले आहे. हळदीकुंकू पास बंद केले आहेत.', true);
        return;
      }
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;
      if (record.status !== 'Paid') {
        showToast('पेमेंट भरले (Paid) झाल्यावरच हळदीकुंकू पास तयार होतील', true);
        return;
      }

      const parts = getVarganiParts(record);
      document.getElementById('haldi-pass-subtitle').textContent =
        `${record.name} — एकूण ${parts.totalPasses} पास (${parts.extraPasses > 0 ? `१ समाविष्ट + ${parts.extraPasses} अतिरिक्त` : '१ वर्गणीत समाविष्ट'})`;
      document.getElementById('haldi-pass-modal-body').innerHTML = buildHaldiPassesHTML(record, true);
      document.getElementById('haldi-pass-print-btn').onclick = () => printHaldiPasses(varganiId);
      document.getElementById('haldi-img-btn').onclick = () => downloadHaldiPassImage(varganiId);
      const hWaBtn = document.getElementById('haldi-whatsapp-btn');
      const hInvBtn = document.getElementById('haldi-invite-whatsapp-btn');
      const showHaldiWa = !isMemberRole();
      if (hWaBtn) {
        hWaBtn.classList.toggle('hidden', !showHaldiWa);
        hWaBtn.onclick = showHaldiWa ? () => sendWhatsAppReceiptAndPass(varganiId) : null;
      }
      if (hInvBtn) {
        hInvBtn.classList.toggle('hidden', !showHaldiWa);
        hInvBtn.onclick = showHaldiWa ? () => sendWhatsAppInvitation(varganiId) : null;
      }

      const modal = document.getElementById('haldi-pass-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeHaldiPassModal() {
      const modal = document.getElementById('haldi-pass-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function printHaldiPasses(varganiId) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record || record.status !== 'Paid') return;

      printMode = 'haldiPass';
      const printEl = document.getElementById('print-report-container');
      printEl.innerHTML = `<div class="max-w-2xl mx-auto space-y-3">${buildHaldiPassesHTML(record)}</div>`;
      window.print();
    }

    // ==================== IMAGE GENERATION & WHATSAPP DIRECT SEND ====================
    function formatWhatsAppPhone(rawMobile) {
      const digits = String(rawMobile || '').replace(/\D/g, '');
      if (digits.length === 10) return '91' + digits;
      if (digits.length === 12 && digits.startsWith('91')) return digits;
      if (digits.length === 11 && digits.startsWith('0')) return '91' + digits.slice(1);
      if (digits.length > 10 && digits.endsWith(digits.slice(-10))) return '91' + digits.slice(-10);
      return digits;
    }

    // Opens WhatsApp chat directly on unsaved mobile numbers (works on Android, iOS & Desktop)
    function openDirectWhatsApp(rawMobile, message) {
      const phone = formatWhatsAppPhone(rawMobile);
      const encodedText = encodeURIComponent(message || '');
      const waUrl = phone
        ? `https://api.whatsapp.com/send?phone=${phone}&text=${encodedText}`
        : `https://api.whatsapp.com/send?text=${encodedText}`;

      const a = document.createElement('a');
      a.href = waUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }

    // MESSAGE 1: Vargani Thank You + Receipt & Haldi Kunku Pass Details
    function buildVarganiReceiptMessage(record) {
      const parts = getVarganiParts(record);
      const isPaid = record.status === 'Paid';
      const recDate = record.date || new Date().toLocaleDateString('mr-IN');
      const passLine = isPaid
        ? `हळदीकुंकू पास: ${parts.totalPasses} पास (${parts.extraPasses > 0 ? `१ समाविष्ट + ${parts.extraPasses} अतिरिक्त` : '१ वर्गणीत समाविष्ट'}) — सोबत जोडले आहेत.`
        : `हळदीकुंकू पास: पेमेंट पूर्ण झाल्यावर जारी केले जातील.`;

      return [
        `नमस्कार ${record.name} जी,`,
        ``,
        `Sindhudurg Mitra Mandal Trust, अहमदाबाद तर्फे आपले मनःपूर्वक आभार!`,
        `आपली ${getActiveSammelan().title} ची वर्गणी यशस्वीरित्या नोंदवली गेली आहे.`,
        ``,
        `*अधिकृत पावती तपशील*`,
        `• पावती क्र.: ${record.receiptNo || '-'}`,
        `• दिनांक: ${recDate}`,
        `• संमेलन वर्गणी: ${formatINR(parts.varganiAmt)}`,
        parts.extraPasses > 0 ? `• हळदीकुंकू पास: १ समाविष्ट (Complimentary) + ${parts.extraPasses} अतिरिक्त (${formatINR(parts.haldiAmt)})` : `• हळदीकुंकू पास: १ वर्गणीत समाविष्ट (Complimentary)`,
        `• *एकूण रक्कम: ${formatINR(parts.totalAmt)}* (${record.mode} — ${isPaid ? 'भरले / Paid' : 'बाकी / Pending'})`,
        `• कुटुंबातील व्यक्ती: ${record.familyCount}`,
        `• स्वीकारणारे (Receiver): ${record.receiverName || '-'}`,
        `• ${passLine}`,
        ``,
        `कृपया संमेलनाच्या दिवशी नोंदणी डेस्कवर ही पावती व हळदीकुंकू पास सोबत ठेवावेत.`,
        `धन्यवाद!`,
        `— Sindhudurg Mitra Mandal Trust, अहमदाबाद`
      ].join('\n');
    }

    // MESSAGE 2: Separate Formal Invitation for Varshik Sammelan 2027
    function buildInvitationMessage(record) {
      const receiverName = String((record && record.receiverName) || '').trim();
      let receiverMobile = String((record && record.receiverMobile) || '').trim();

      if (receiverName && !receiverMobile) {
        const target = receiverName.toLowerCase();
        const kMatch = (Array.isArray(state.karyakartas) ? state.karyakartas : []).find(
          k => String(k.name || '').trim().toLowerCase() === target
        );
        if (kMatch && kMatch.mobile) {
          receiverMobile = String(kMatch.mobile).trim();
        } else {
          const org = getOrgLeadership();
          const execPairs = [
            [org.presidentName, org.presidentMobile],
            [org.vicePresidentName, org.vicePresidentMobile],
            [org.secretaryName, org.secretaryMobile],
            [org.jointSecretaryName, org.jointSecretaryMobile],
            [org.treasurerName, org.treasurerMobile],
            [org.jointTreasurerName, org.jointTreasurerMobile]
          ];
          const eMatch = execPairs.find(([n]) => String(n || '').trim().toLowerCase() === target);
          if (eMatch && eMatch[1]) {
            receiverMobile = String(eMatch[1]).trim();
          }
        }
      }

      const contactLines = [];
      if (receiverName) {
        contactLines.push(`• ${receiverName}${receiverMobile ? ' — ' + receiverMobile : ''}`);
      } else {
        const org = getOrgLeadership();
        if (org.secretaryName || org.secretaryMobile) {
          contactLines.push(`• ${org.secretaryName || 'सेक्रेटरी'}${org.secretaryMobile ? ' — ' + org.secretaryMobile : ''}`);
        }
      }

      return [
        `॥ श्री गणेशाय नमः ॥`,
        `━━━━━━━━━━━━━━━━━━━━`,
        `*सस्नेह निमंत्रण — २० वे वार्षिक स्नेहसंमेलन २०२७*`,
        `*Sindhudurg Mitra Mandal Trust, अहमदाबाद*`,
        `━━━━━━━━━━━━━━━━━━━━`,
        ``,
        `सन्माननीय श्री./सौ. *${record.name}*,`,
        `सप्रेम नमस्कार.`,
        ``,
        `Sindhudurg Mitra Mandal Trust, अहमदाबाद तर्फे आयोजित *२० व्या वार्षिक स्नेहसंमेलनास* आपणास व आपल्या संपूर्ण परिवारास सहकुटुंब उपस्थित राहण्याचे हार्दिक व आग्रहाचे निमंत्रण!`,
        ``,
        `📅 *दिनांक:* रविवार, २४ जानेवारी २०२७`,
        `📍 *स्थळ:* नरोत्तम झवेरी हॉल, पालडी पोलीस चौकीजवळ, म्युझियम रोड, भटाचार्य रोड, कोचरब, पालडी, अहमदाबाद – ३८०००६`,
        ``,
        `📌 *नम्र विनंती:* कृपया वेळेवर उपस्थित राहून कार्यक्रमाची शोभा वाढवावी. येताना आपली डिजिटल पावती व हळदीकुंकू QR पास सोबत ठेवावा.`,
        ``,
        ...(contactLines.length > 0 ? [`📞 *अधिक माहितीसाठी संपर्क:*`, ...contactLines, ``] : []),
        `आपले नम्र,`,
        `*अध्यक्ष, सेक्रेटरी व समस्त कार्यकारिणी सदस्य*`,
        `Sindhudurg Mitra Mandal Trust, अहमदाबाद`
      ].join('\n');
    }

    async function renderHtmlToBlob(innerHtml, captureWidth = 640) {
      if (typeof html2canvas !== 'function') {
        throw new Error('html2canvas not loaded');
      }
      const stage = document.getElementById('image-capture-stage');
      if (!stage) throw new Error('Image capture area not found');

      // Keep the capture node rendered. visibility:hidden causes html2canvas
      // to produce a blank PNG even though the receipt HTML is present.
      stage.style.width = captureWidth + 'px';
      stage.style.maxWidth = captureWidth + 'px';
      stage.style.visibility = 'visible';
      stage.style.display = 'block';
      stage.innerHTML = innerHtml;

      try {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        // Wait for embedded or external images (including the inline logo).
        const images = Array.from(stage.querySelectorAll('img'));
        await Promise.all(images.map(img => {
          if (img.complete && img.naturalWidth > 0) return Promise.resolve();
          if (typeof img.decode === 'function') return img.decode().catch(() => {});
          return new Promise(resolve => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        }));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

        const canvas = await html2canvas(stage, {
          scale: 2,
          backgroundColor: '#FFFFFF',
          useCORS: true,
          allowTaint: false,
          logging: false,
          width: captureWidth,
          windowWidth: Math.max(document.documentElement.clientWidth, captureWidth)
        });

        return await new Promise((resolve, reject) => {
          canvas.toBlob(blob => {
            if (blob && blob.size > 1000) resolve(blob);
            else reject(new Error('Receipt image is empty or could not be created'));
          }, 'image/png');
        });
      } finally {
        stage.innerHTML = '';
      }
    }

    function triggerBlobDownload(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }

    async function downloadReceiptImage(varganiId) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;
      try {
        showToast('पावती इमेज तयार होत आहे...');
        const blob = await renderHtmlToBlob(buildReceiptHTML(record), 600);
        const safeNo = (record.receiptNo || 'receipt').replace(/[^a-zA-Z0-9_-]/g, '_');
        triggerBlobDownload(blob, `Receipt_${safeNo}.png`);
        showToast('पावती इमेज (PNG) डाउनलोड झाली');
      } catch (err) {
        console.error(err);
        showToast('इमेज तयार करताना अडचण आली — इंटरनेट कनेक्शन तपासा', true);
      }
    }

    async function downloadSingleHaldiPassImage(varganiId, passIndex) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record || record.status !== 'Paid') {
        showToast('पेमेंट भरले (Paid) झाल्यावरच पास इमेज मिळेल', true);
        return;
      }
      try {
        showToast(`पास ${passIndex} ची इमेज तयार होत आहे...`);
        const blob = await renderHtmlToBlob(buildSingleHaldiPassHTML(record, passIndex), 680);
        const safeNo = (record.receiptNo || 'pass').replace(/[^a-zA-Z0-9_-]/g, '_');
        triggerBlobDownload(blob, `HaldiKunku_Pass_${safeNo}_${passIndex}.png`);
        showToast(`पास ${passIndex} इमेज (PNG) डाउनलोड झाली`);
      } catch (err) {
        console.error(err);
        showToast('पास इमेज तयार करताना अडचण आली — इंटरनेट कनेक्शन तपासा', true);
      }
    }

    async function downloadHaldiPassImage(varganiId) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record || record.status !== 'Paid') {
        showToast('पेमेंट भरले (Paid) झाल्यावरच पास इमेज मिळेल', true);
        return;
      }
      try {
        const parts = getVarganiParts(record);
        const safeNo = (record.receiptNo || 'pass').replace(/[^a-zA-Z0-9_-]/g, '_');
        showToast(`एकूण ${parts.totalPasses} वेगवेगळ्या पास इमेज तयार होत आहेत...`);
        for (let i = 1; i <= parts.totalPasses; i++) {
          const blob = await renderHtmlToBlob(buildSingleHaldiPassHTML(record, i), 680);
          triggerBlobDownload(blob, `HaldiKunku_Pass_${safeNo}_${i}.png`);
          if (i < parts.totalPasses) {
            await new Promise(r => setTimeout(r, 350));
          }
        }
        showToast(`सर्व ${parts.totalPasses} पास वेगवेगळ्या PNG इमेजमध्ये डाउनलोड झाले`);
      } catch (err) {
        console.error(err);
        showToast('पास इमेज तयार करताना अडचण आली — इंटरनेट कनेक्शन तपासा', true);
      }
    }

    // SEND MESSAGE 1: Receipt + Pass PNG Images + Vargani Thank You Message
    async function sendWhatsAppReceiptAndPass(varganiId) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;

      const message = buildVarganiReceiptMessage(record);
      const phone = formatWhatsAppPhone(record.mobile);
      const safeNo = (record.receiptNo || 'SMM2027').replace(/[^a-zA-Z0-9_-]/g, '_');
      const isPaid = record.status === 'Paid';

      const filesToShare = [];

      // 1. Generate Receipt PNG & Haldi Kunku Pass PNG
      try {
        showToast('पावती व पास इमेज तयार होत आहेत...');
        const receiptBlob = await renderHtmlToBlob(buildReceiptHTML(record), 600);
        filesToShare.push(new File([receiptBlob], `Receipt_${safeNo}.png`, { type: 'image/png' }));

        if (isPaid) {
          const parts = getVarganiParts(record);
          for (let i = 1; i <= parts.totalPasses; i++) {
            const passBlob = await renderHtmlToBlob(buildSingleHaldiPassHTML(record, i), 680);
            filesToShare.push(new File([passBlob], `HaldiKunku_Pass_${safeNo}_${i}.png`, { type: 'image/png' }));
          }
        }
      } catch (err) {
        console.error('Image capture failed:', err);
      }

      // 2. Download PNG files so they are ready in Gallery/Downloads to attach
      for (let idx = 0; idx < filesToShare.length; idx++) {
        triggerBlobDownload(filesToShare[idx], filesToShare[idx].name);
        if (idx < filesToShare.length - 1) {
          await new Promise(r => setTimeout(r, 300));
        }
      }

      // 3. Always open direct WhatsApp chat for the phone number (works even if contact is NOT saved)
      openDirectWhatsApp(record.mobile, message);

      showToast(
        filesToShare.length > 0
          ? 'थेट नंबरवर WhatsApp उघडले! पावती व पास इमेज Downloads मध्ये सेव्ह झाल्या आहेत — Attach करून Send करा.'
          : 'थेट मोबाईल नंबरवर WhatsApp उघडले'
      );
    }

    // SEND MESSAGE 2: Separate Invitation Message directly to WhatsApp
    function sendWhatsAppInvitation(varganiId) {
      const record = state.registrations.vargani.find(x => x.id === varganiId);
      if (!record) return;

      const message = buildInvitationMessage(record);
      openDirectWhatsApp(record.mobile, message);
      showToast(record.mobile ? 'थेट मोबाईल नंबरवर निमंत्रण WhatsApp उघडले' : 'संमेलन निमंत्रण मेसेजसह WhatsApp उघडले');
    }

    function addStudent() {
      if (!canManageCommitteeSection('students')) {
        showToast(`फक्त विद्यार्थी गुणगौरव समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) नोंद करू शकतात: ${getCommitteeHeadDisplayText('students')}`, true);
        return;
      }
      const name = requireInput('s-name', 'विद्यार्थ्याचे नाव');
      if (!name) return;
      const exam = document.getElementById('s-exam').value;
      const rawResult = document.getElementById('s-result').value.trim();
      const elig = validateStudentEligibility(exam, rawResult);
      if (!elig.ok) {
        showToast(elig.msg, true);
        document.getElementById('s-result')?.focus();
        return;
      }
      const nowTs = Date.now();
      const hasPhoto = !!staffMarksheetUploadData;

      state.registrations.students.push({
        id: uid('S'),
        name,
        parent: document.getElementById('s-parent').value.trim(),
        exam,
        result: elig.formatted,
        mobile: (document.getElementById('s-mobile')?.value || '').trim(),
        marksheet: hasPhoto ? 'होय' : document.getElementById('s-marksheet').value,
        marksheetPhoto: staffMarksheetUploadData || '',
        marksheetPhotoName: staffMarksheetUploadName || '',
        gift: document.getElementById('s-gift').value,
        createdAt: nowTs,
        updatedAt: nowTs
      });
      staffMarksheetUploadData = '';
      staffMarksheetUploadName = '';
      saveState();
      renderAll();
      showToast(hasPhoto ? '✔ विद्यार्थ्याची नोंद व गुणपत्रिका फोटो सेव्ह झाली' : 'विद्यार्थ्याची नोंद झाली');
    }

    async function addCultural() {
      if (!canManageCommitteeSection('cultural')) {
        showToast(`फक्त सांस्कृतिक समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) नोंद करू शकतात: ${getCommitteeHeadDisplayText('cultural')}`, true);
        return;
      }
      const name = requireInput('cu-name', 'कलाकार / ग्रुपचे नाव');
      if (!name) return;

      const type = document.getElementById('cu-type').value;
      const isDance = (type === 'नृत्य');
      const songNameEl = document.getElementById('cu-song-name');
      const songFileEl = document.getElementById('cu-song-file');
      const songName = isDance && songNameEl ? songNameEl.value.trim() : '';
      const songFile = isDance && songFileEl && songFileEl.files && songFileEl.files[0] ? songFileEl.files[0] : null;

      const newId = uid('CU');
      let hasSongFile = false;
      let songFileName = '';

      if (songFile) {
        try {
          await saveSongBlob(newId, songFile);
          hasSongFile = true;
          songFileName = songFile.name;
        } catch (err) {
          console.error('Audio save error:', err);
          showToast('गाण्याची फाईल सेव्ह करताना अडचण आली', true);
        }
      }

      state.registrations.cultural.push({
        id: newId,
        name,
        type,
        songName,
        hasSongFile,
        songFileName,
        duration: Math.max(1, Number(document.getElementById('cu-dur').value) || 5),
        contact: document.getElementById('cu-contact').value.trim(),
        ready: hasSongFile ? 'होय' : 'नाही'
      });
      saveState();
      renderAll();
      showToast(hasSongFile ? 'सांस्कृतिक कार्यक्रम व गाण्याची फाईल सेव्ह झाली' : 'सांस्कृतिक कार्यक्रम नोंदवला');
    }

    function addSweetDonor() {
      const name = requireInput('sd-name', 'देणगीदाराचे नाव');
      if (!name) return;

      state.registrations.sweetDonors.push({
        id: uid('SD'),
        name,
        item: document.getElementById('sd-item').value.trim(),
        checked: 'नाही'
      });
      saveState();
      renderAll();
      showToast('स्वीट देणगीदार नोंदवला');
    }

    function addSeniorCitizen() {
      if (!canManageCommitteeSection('seniors')) {
        showToast(`फक्त वरिष्ठ नागरिक समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) नोंद करू शकतात: ${getCommitteeHeadDisplayText('seniors')}`, true);
        return;
      }
      const name = requireInput('sc-name', 'वरिष्ठ नागरिकाचे नाव');
      if (!name) return;

      if (!Array.isArray(state.registrations.seniorCitizens)) {
        state.registrations.seniorCitizens = [];
      }

      const age = (document.getElementById('sc-age')?.value || '').trim();
      const gav = (document.getElementById('sc-gav')?.value || '').trim();
      const mobile = (document.getElementById('sc-mobile')?.value || '').trim();
      const honoured = (document.getElementById('sc-honoured')?.value || 'नाही');
      const notes = (document.getElementById('sc-notes')?.value || '').trim();
      const nowTs = Date.now();

      state.registrations.seniorCitizens.push({
        id: uid('SC'),
        name,
        age,
        gav,
        mobile,
        honoured,
        notes,
        createdAt: nowTs,
        updatedAt: nowTs
      });
      regListExpanded.seniorCitizens = true;
      saveState();
      renderAll();
      showToast(`✔ वरिष्ठ नागरिक '${name}' नोंदवले गेले`);
    }

    function toggleRegField(listKey, id, field, valA, valB) {
      const commMap = { cultural: 'cultural', students: 'students', seniorCitizens: 'seniors' };
      if (commMap[listKey] && !canManageCommitteeSection(commMap[listKey])) {
        showToast('या यादीत बदल करण्याचे अधिकार फक्त जबाबदार कार्यकर्त्याकडे (किंवा अध्यक्षांकडे) आहेत.', true);
        return;
      }
      const item = state.registrations[listKey].find(x => x.id === id);
      if (!item) return;
      item[field] = item[field] === valA ? valB : valA;
      item.updatedAt = Date.now();
      saveState();
      renderAll();
    }

    function deleteRegItem(listKey, id) {
      if (isMemberRole()) {
        showToast('फक्त कार्यकर्ता / खजिनदार / अध्यक्ष नोंद काढू शकतात', true);
        return;
      }
      if ((listKey === 'vargani' || listKey === 'donations') && !isAdminRole()) {
        showToast('फक्त अध्यक्ष (Admin) वर्गणी किंवा देणगी नोंद काढू शकतात', true);
        return;
      }
      const delCommMap = { cultural: 'cultural', students: 'students', seniorCitizens: 'seniors' };
      if (delCommMap[listKey] && !canManageCommitteeSection(delCommMap[listKey])) {
        showToast('या यादीतून नाव काढण्याचे अधिकार फक्त जबाबदार कार्यकर्त्याकडे (किंवा अध्यक्षांकडे) आहेत.', true);
        return;
      }
      openConfirmModal('नोंद कायमची काढायची का?', 'ही नोंद तुमच्या मोबाईलमधून आणि Google Drive मधून कायमची काढली जाईल.', () => {
        if (listKey === 'cultural') {
          if (currentPlayingCulturalId === id && currentAudioEl) {
            currentAudioEl.pause();
            currentAudioEl = null;
            currentPlayingCulturalId = null;
          }
          deleteSongBlob(id);
        }
        const removedObj = (state.registrations[listKey] || []).find(x => x.id === id);
        markDeleted(id);
        state.registrations[listKey] = (state.registrations[listKey] || []).filter(x => x.id !== id);
        appendAuditLog('DELETE', listKey, `नोंद हटवली: ${(removedObj && (removedObj.receiptNo || removedObj.name)) || id}`);
        saveState();
        renderAll();
        showToast('नोंद कायमची काढली गेली (Drive वर सिंक होत आहे)');
      });
    }

    // ==================== EDIT SAVED ENTRIES (MODALS) ====================
    function showEditModal(title, bodyHtml, onSave) {
      document.getElementById('edit-modal-title').textContent = title;
      document.getElementById('edit-modal-body').innerHTML = bodyHtml;
      document.getElementById('edit-modal-save-btn').onclick = onSave;
      const modal = document.getElementById('edit-record-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeEditModal() {
      const modal = document.getElementById('edit-record-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function updateEditVarganiTotal() {
      const vEl = document.getElementById('ev-amount');
      const epEl = document.getElementById('ev-extra-passes');
      const totalEl = document.getElementById('ev-live-total');
      const vAmt = vEl ? Math.max(0, Number(vEl.value) || 0) : 0;
      const extraPasses = epEl ? Math.max(0, Math.floor(Number(epEl.value) || 0)) : 0;
      const haldiAmt = extraPasses * EXTRA_HALDI_PASS_RATE;
      if (totalEl) {
        totalEl.textContent = `${formatINR(vAmt + haldiAmt)} (एकूण ${1 + extraPasses} पास)`;
      }
    }

    function openEditVarganiModal(id) {
      const r = state.registrations.vargani.find(x => x.id === id);
      if (!r) return;
      const parts = getVarganiParts(r);

      const bodyHtml = `
        <div class="p-2.5 rounded bg-navy-subtle border border-navy/15 text-xs flex items-center justify-between">
          <span class="text-navy font-medium">नवीन एकूण रक्कम व पास:</span>
          <strong id="ev-live-total" class="text-emerald-700">${formatINR(parts.totalAmt)} (एकूण ${parts.totalPasses} पास)</strong>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">सदस्याचे नाव *</label>
            <input id="ev-name" type="text" value="${esc(r.name)}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">मोबाईल क्रमांक</label>
            <input id="ev-mobile" type="tel" value="${esc(r.mobile || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">पावती क्र.</label>
            <input id="ev-receipt" type="text" value="${esc(r.receiptNo || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded font-mono" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">संमेलन वर्गणी (₹)</label>
            <input id="ev-amount" type="number" min="0" value="${parts.varganiAmt}" oninput="updateEditVarganiTotal()" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">अतिरिक्त हळदीकुंकू पास (₹५०/पास)</label>
            <input id="ev-extra-passes" type="number" min="0" step="1" value="${parts.extraPasses}" oninput="updateEditVarganiTotal()" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">कुटुंबातील व्यक्ती</label>
            <input id="ev-family" type="number" min="1" value="${r.familyCount || 1}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">माध्यम (Mode)</label>
            <select id="ev-mode" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="UPI" ${r.mode === 'UPI' ? 'selected' : ''}>UPI</option>
              <option value="Cash" ${r.mode === 'Cash' ? 'selected' : ''}>रोख (Cash)</option>
            </select>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">स्थिती (Status)</label>
            <select id="ev-status" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="Paid" ${r.status === 'Paid' ? 'selected' : ''}>भरले (Paid)</option>
              <option value="Pending" ${r.status !== 'Paid' ? 'selected' : ''}>बाकी (Pending)</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label class="block font-semibold text-gray-700 mb-1">स्वीकारणाऱ्याचे नाव (Receiver) *</label>
            <input id="ev-receiver" type="text" value="${esc(r.receiverName || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div class="sm:col-span-2 pt-2 border-t border-gray-200">
            <label class="block font-bold text-navy mb-1.5">हळदीकुंकू लाणी वितरण स्थिती (Admin Edit — प्रत्येक पासनुसार):</label>
            <div class="space-y-1.5">
              ${Array.from({ length: parts.totalPasses }, (_, idx) => {
                const pIdx = idx + 1;
                const pCode = getPassCode(r, pIdx);
                const cInfo = getPassClaimInfo(r, pIdx);
                return `
                  <div class="flex items-center justify-between gap-2 p-2 rounded bg-gray-50 border border-gray-200">
                    <div>
                      <span class="font-mono font-bold text-navy">${esc(pCode)}</span>
                      <span class="text-gray-500 ml-1">(${pIdx === 1 ? 'समाविष्ट पास' : 'अतिरिक्त पास'})</span>
                      ${cInfo && cInfo.claimedAt ? `<div class="text-[10px] text-emerald-700">वेळ: ${esc(cInfo.claimedAt)}</div>` : ''}
                    </div>
                    <select id="ev-lani-pass-${pIdx}" class="px-2.5 py-1.5 text-xs font-semibold border border-gray-300 rounded bg-white">
                      <option value="pending" ${!cInfo ? 'selected' : ''}>लाणी बाकी (Pending)</option>
                      <option value="claimed" ${cInfo ? 'selected' : ''}>✔ लाणी मिळाली (Received)</option>
                    </select>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;

      showEditModal('वर्गणी नोंद एडिट करा (Edit Vargani)', bodyHtml, () => {
        const name = requireInput('ev-name', 'सदस्याचे नाव');
        if (!name) return;
        const receiverName = requireInput('ev-receiver', 'स्वीकारणाऱ्याचे नाव (Receiver)');
        if (!receiverName) return;

        const editedReceipt = document.getElementById('ev-receipt').value.trim() || r.receiptNo;
        if (isReceiptNoTaken(editedReceipt, r.id)) {
          showToast(`पावती क्र. '${editedReceipt}' दुसऱ्या नोंदीसाठी आधीच वापरला आहे!`, true);
          return;
        }

        const varganiAmount = Math.max(0, Number(document.getElementById('ev-amount').value) || 0);
        const extraHaldiPasses = Math.max(0, Math.floor(Number(document.getElementById('ev-extra-passes').value) || 0));
        const haldiAmount = extraHaldiPasses * EXTRA_HALDI_PASS_RATE;

        r.name = name;
        r.mobile = document.getElementById('ev-mobile').value.trim();
        r.receiptNo = editedReceipt;
        r.varganiAmount = varganiAmount;
        r.extraHaldiPasses = extraHaldiPasses;
        r.haldiAmount = haldiAmount;
        r.amount = varganiAmount + haldiAmount;
        r.familyCount = Math.max(1, Number(document.getElementById('ev-family').value) || 1);
        r.mode = document.getElementById('ev-mode').value;
        r.status = document.getElementById('ev-status').value;
        r.receiverName = receiverName;
        ensurePassCodesForRecord(r);

        // Save Admin edits to Lani status for each existing pass
        if (!r.laniClaims) r.laniClaims = {};
        const nowStr = new Date().toLocaleString('mr-IN', {
          day: '2-digit', month: '2-digit', year: 'numeric',
          hour: '2-digit', minute: '2-digit'
        });
        for (let pIdx = 1; pIdx <= parts.totalPasses; pIdx++) {
          const selEl = document.getElementById(`ev-lani-pass-${pIdx}`);
          if (!selEl) continue;
          const pKey = String(pIdx);
          if (selEl.value === 'claimed') {
            if (!r.laniClaims[pKey] || !r.laniClaims[pKey].claimed) {
              r.laniClaims[pKey] = {
                claimed: true,
                claimedAt: nowStr,
                passCode: getPassCode(r, pIdx),
                editedByAdmin: true
              };
            }
          } else {
            delete r.laniClaims[pKey];
          }
        }
        r.updatedAt = Date.now();
        recordUsedNumbersFromState();
        appendAuditLog('UPDATE', 'Vargani', `वर्गणी पावती ${r.receiptNo} अपडेट: ${r.name} — ${formatINR(r.amount)} (${r.mode}, ${r.status})`);

        saveState();
        renderAll();
        closeEditModal();
        refreshOpenReceiptAndPassModals(r.id);
        showToast('वर्गणी नोंद, पावती व पास आपोआप अपडेट झाले');
      });
    }

    function openEditStudentModal(id) {
      if (!canManageCommitteeSection('students')) {
        showToast('फक्त विद्यार्थी गुणगौरव समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) एडिट करू शकतात.', true);
        return;
      }
      const r = state.registrations.students.find(x => x.id === id);
      if (!r) return;

      const bodyHtml = `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">विद्यार्थ्याचे नाव *</label>
            <input id="es-name" type="text" value="${esc(r.name)}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">पालकांचे नाव</label>
            <input id="es-parent" type="text" value="${esc(r.parent || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">परीक्षा</label>
            <select id="es-exam" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="१०वी" ${r.exam === '१०वी' ? 'selected' : ''}>१०वी (10th)</option>
              <option value="१२वी" ${r.exam === '१२वी' ? 'selected' : ''}>१२वी (12th)</option>
              <option value="डिग्री" ${r.exam === 'डिग्री' ? 'selected' : ''}>डिग्री (Degree)</option>
            </select>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">टक्केवारी / निकाल</label>
            <input id="es-result" type="text" value="${esc(r.result || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">गुणपत्रिका मिळाली</label>
            <select id="es-marksheet" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="होय" ${r.marksheet === 'होय' ? 'selected' : ''}>होय</option>
              <option value="नाही" ${r.marksheet !== 'होय' ? 'selected' : ''}>नाही</option>
            </select>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">भेटवस्तू तयार</label>
            <select id="es-gift" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="होय" ${r.gift === 'होय' ? 'selected' : ''}>होय</option>
              <option value="नाही" ${r.gift !== 'होय' ? 'selected' : ''}>नाही</option>
            </select>
          </div>
        </div>
      `;

      showEditModal('विद्यार्थी नोंद एडिट करा (Edit Student)', bodyHtml, () => {
        const name = requireInput('es-name', 'विद्यार्थ्याचे नाव');
        if (!name) return;

        r.name = name;
        r.parent = document.getElementById('es-parent').value.trim();
        r.exam = document.getElementById('es-exam').value;
        r.result = document.getElementById('es-result').value.trim();
        r.marksheet = document.getElementById('es-marksheet').value;
        r.gift = document.getElementById('es-gift').value;

        saveState();
        renderAll();
        closeEditModal();
        showToast('विद्यार्थ्याची नोंद अपडेट झाली');
      });
    }

    function openEditCulturalModal(id) {
      if (!canManageCommitteeSection('cultural')) {
        showToast('फक्त सांस्कृतिक समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) एडिट करू शकतात.', true);
        return;
      }
      const r = state.registrations.cultural.find(x => x.id === id);
      if (!r) return;

      const isDance = r.type === 'नृत्य';
      const bodyHtml = `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="sm:col-span-2">
            <label class="block font-semibold text-gray-700 mb-1">कलाकार / ग्रुपचे नाव *</label>
            <input id="ecu-name" type="text" value="${esc(r.name)}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">प्रकार</label>
            <select id="ecu-type" onchange="toggleCulturalDanceFields(this.value, 'ecu-dance-fields')" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="नृत्य" ${r.type === 'नृत्य' ? 'selected' : ''}>नृत्य (Dance)</option>
              <option value="गाणे" ${r.type === 'गाणे' ? 'selected' : ''}>गाणे (Song)</option>
              <option value="नाटिका" ${r.type === 'नाटिका' ? 'selected' : ''}>नाटिका (Skit)</option>
              <option value="इतर" ${r.type === 'इतर' ? 'selected' : ''}>इतर (Other)</option>
            </select>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">वेळ (मिनिटे)</label>
            <input id="ecu-dur" type="number" min="1" value="${r.duration || 5}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">संपर्क क्रमांक</label>
            <input id="ecu-contact" type="tel" value="${esc(r.contact || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">ट्रॅक / साहित्य तयार</label>
            <select id="ecu-ready" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="होय" ${r.ready === 'होय' ? 'selected' : ''}>होय</option>
              <option value="नाही" ${r.ready !== 'होय' ? 'selected' : ''}>नाही</option>
            </select>
          </div>
        </div>

        <div id="ecu-dance-fields" class="${isDance ? '' : 'hidden'} mt-3 pt-3 border-t border-gray-200 space-y-3 text-xs">
          <div>
            <label class="block font-semibold text-navy mb-1">नृत्यासाठी गाण्याचे नाव (Song Name)</label>
            <input id="ecu-song-name" type="text" value="${esc(r.songName || '')}" placeholder="गाण्याचे नाव..." class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-navy mb-1">गाण्याची ऑडिओ फाईल अपलोड / बदला (MP3 / Audio)</label>
            <input id="ecu-song-file" type="file" accept="audio/*" class="w-full px-2 py-1.5 border border-gray-300 rounded bg-white" />
            ${r.hasSongFile ? `<p class="text-[11px] text-emerald-700 mt-1">सध्याची फाईल: <strong>${esc(r.songFileName || 'Audio File')}</strong> (नवीन फाईल निवडल्यास जुनी बदलेल)</p>` : ''}
          </div>
        </div>
      `;

      showEditModal('सांस्कृतिक कार्यक्रम एडिट करा', bodyHtml, async () => {
        const name = requireInput('ecu-name', 'कलाकार / ग्रुपचे नाव');
        if (!name) return;

        const type = document.getElementById('ecu-type').value;
        r.name = name;
        r.type = type;
        r.duration = Math.max(1, Number(document.getElementById('ecu-dur').value) || 5);
        r.contact = document.getElementById('ecu-contact').value.trim();
        r.ready = document.getElementById('ecu-ready').value;

        if (type === 'नृत्य') {
          r.songName = document.getElementById('ecu-song-name').value.trim();
          const fileEl = document.getElementById('ecu-song-file');
          const newFile = fileEl && fileEl.files && fileEl.files[0] ? fileEl.files[0] : null;
          if (newFile) {
            try {
              await saveSongBlob(r.id, newFile);
              r.hasSongFile = true;
              r.songFileName = newFile.name;
              r.ready = 'होय';
            } catch (err) {
              showToast('गाण्याची फाईल सेव्ह करताना अडचण आली', true);
            }
          }
        } else {
          r.songName = '';
        }

        saveState();
        renderAll();
        closeEditModal();
        showToast('सांस्कृतिक नोंद अपडेट झाली');
      });
    }

    function openEditSweetDonorModal(id) {
      const r = state.registrations.sweetDonors.find(x => x.id === id);
      if (!r) return;

      const bodyHtml = `
        <div class="space-y-3 text-xs">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">देणगीदाराचे नाव (बॅनरसाठी) *</label>
            <input id="esd-name" type="text" value="${esc(r.name)}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">रक्कम / मिठाई तपशील</label>
            <input id="esd-item" type="text" value="${esc(r.item || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">बॅनर नाव तपासले का?</label>
            <select id="esd-checked" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="होय" ${r.checked === 'होय' ? 'selected' : ''}>होय</option>
              <option value="नाही" ${r.checked !== 'होय' ? 'selected' : ''}>नाही</option>
            </select>
          </div>
        </div>
      `;

      showEditModal('स्वीट देणगीदार एडिट करा', bodyHtml, () => {
        const name = requireInput('esd-name', 'देणगीदाराचे नाव');
        if (!name) return;

        r.name = name;
        r.item = document.getElementById('esd-item').value.trim();
        r.checked = document.getElementById('esd-checked').value;

        saveState();
        renderAll();
        closeEditModal();
        showToast('देणगीदाराची नोंद अपडेट झाली');
      });
    }

    function openEditSeniorCitizenModal(id) {
      if (!canManageCommitteeSection('seniors')) {
        showToast('फक्त वरिष्ठ नागरिक समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) एडिट करू शकतात.', true);
        return;
      }
      const r = (state.registrations.seniorCitizens || []).find(x => x.id === id);
      if (!r) return;

      const bodyHtml = `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="sm:col-span-2">
            <label class="block font-semibold text-gray-700 mb-1">वरिष्ठ नागरिकाचे पूर्ण नाव *</label>
            <input id="esc-name" type="text" value="${esc(r.name)}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">वय (Age)</label>
            <input id="esc-age" type="number" min="50" max="120" value="${esc(r.age || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">मूळ गाव / तालुका</label>
            <input id="esc-gav" type="text" value="${esc(r.gav || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">मोबाईल क्रमांक</label>
            <input id="esc-mobile" type="tel" value="${esc(r.mobile || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">सत्कार स्थिती</label>
            <select id="esc-honoured" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="नाही" ${r.honoured !== 'होय' ? 'selected' : ''}>बाकी</option>
              <option value="होय" ${r.honoured === 'होय' ? 'selected' : ''}>पूर्ण (सत्कार झाला)</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label class="block font-semibold text-gray-700 mb-1">विशेष परिचय / सन्मान तपशील</label>
            <input id="esc-notes" type="text" value="${esc(r.notes || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
        </div>
      `;

      showEditModal('वरिष्ठ नागरिक नोंद एडिट करा', bodyHtml, () => {
        const name = requireInput('esc-name', 'वरिष्ठ नागरिकाचे नाव');
        if (!name) return;

        r.name = name;
        r.age = document.getElementById('esc-age').value.trim();
        r.gav = document.getElementById('esc-gav').value.trim();
        r.mobile = document.getElementById('esc-mobile').value.trim();
        r.honoured = document.getElementById('esc-honoured').value;
        r.notes = document.getElementById('esc-notes').value.trim();
        r.updatedAt = Date.now();

        saveState();
        renderAll();
        closeEditModal();
        showToast('वरिष्ठ नागरिक नोंद अपडेट झाली');
      });
    }

    function openEditEscalationModal(id) {
      const e = state.escalations.find(x => x.id === id);
      if (!e) return;

      const bodyHtml = `
        <div class="space-y-3 text-xs">
          <div>
            <label class="block font-semibold text-gray-700 mb-1">अडचणीचा तपशील *</label>
            <input id="eesc-issue" type="text" value="${esc(e.issue)}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block font-semibold text-gray-700 mb-1">कळवणारे सदस्य</label>
              <input id="eesc-by" type="text" value="${esc(e.reportedBy || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">सेक्रेटरी श्री यांना कळवले?</label>
              <select id="eesc-sec" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
                <option value="होय" ${e.reportedToSec === 'होय' ? 'selected' : ''}>होय</option>
                <option value="नाही" ${e.reportedToSec !== 'होय' ? 'selected' : ''}>नाही</option>
              </select>
            </div>
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">पर्यायी व्यवस्था / उपाय</label>
            <input id="eesc-sol" type="text" value="${esc(e.solution || '')}" class="w-full px-2.5 py-2 border border-gray-300 rounded" />
          </div>
          <div>
            <label class="block font-semibold text-gray-700 mb-1">स्थिती</label>
            <select id="eesc-status" class="w-full px-2.5 py-2 border border-gray-300 rounded bg-white">
              <option value="प्रलंबित" ${e.status !== 'सोडवले' ? 'selected' : ''}>प्रलंबित</option>
              <option value="सोडवले" ${e.status === 'सोडवले' ? 'selected' : ''}>सोडवले</option>
            </select>
          </div>
        </div>
      `;

      showEditModal('अडचण नोंद एडिट करा', bodyHtml, () => {
        const issue = requireInput('eesc-issue', 'अडचणीचा तपशील');
        if (!issue) return;

        e.issue = issue;
        e.reportedBy = document.getElementById('eesc-by').value.trim();
        e.reportedToSec = document.getElementById('eesc-sec').value;
        e.solution = document.getElementById('eesc-sol').value.trim();
        e.status = document.getElementById('eesc-status').value;

        saveState();
        renderAll();
        closeEditModal();
        showToast('अडचणीची नोंद अपडेट झाली');
      });
    }

    // ==================== PAGE 4 (BUDGET & HISHEB — COMPLETE KHAJANCHI HUB) ====================
    function computeKhajanchiModeBreakdown() {
      let varganiUpi = 0, varganiCash = 0, varganiOther = 0;
      let donUpi = 0, donCash = 0, donOther = 0;

      (state.registrations.vargani || []).forEach(v => {
        if (v.status !== 'Paid') return;
        const amt = getVarganiParts(v).totalAmt;
        const m = String(v.mode || 'Cash').trim().toLowerCase();
        if (m === 'upi') varganiUpi += amt;
        else if (m === 'cash') varganiCash += amt;
        else varganiOther += amt;
      });

      (state.registrations.donations || []).forEach(d => {
        if (d.status !== 'Paid') return;
        const amt = Number(d.amount) || 0;
        const m = String(d.mode || 'Cash').trim().toLowerCase();
        if (m === 'upi') donUpi += amt;
        else if (m === 'cash') donCash += amt;
        else donOther += amt;
      });

      let depUpi = 0, depCash = 0, depTotal = 0;
      (state.karyakartaDeposits || []).forEach(dep => {
        const amt = Number(dep.amount) || 0;
        const m = String(dep.mode || 'Cash').trim().toLowerCase();
        depTotal += amt;
        if (m === 'upi') depUpi += amt;
        else depCash += amt;
      });

      const totalUpi = varganiUpi + donUpi;
      const totalCash = varganiCash + donCash;
      const totalOther = varganiOther + donOther;
      const totalCollected = totalUpi + totalCash + totalOther;
      const pendingWithKaryakartas = totalCollected - depTotal;

      return {
        varganiUpi, varganiCash, varganiOther,
        donUpi, donCash, donOther,
        totalUpi, totalCash, totalOther,
        totalCollected, depTotal, depUpi, depCash, pendingWithKaryakartas
      };
    }

    function renderPage5Budget() {
      if (!isKhajindarOrAdmin()) {
        return `
          <div class="p-8 rounded border border-amber-200 bg-amber-50 text-center space-y-3 max-w-lg mx-auto my-8">
            <h2 class="text-lg font-bold text-navy">अंदाजपत्रक व हिशेब — मर्यादित प्रवेश</h2>
            <p class="text-xs sm:text-sm text-gray-700">हा विभाग फक्त <strong>खजिनदार (Khajindar)</strong> किंवा <strong>अध्यक्ष / Admin</strong> यांच्यासाठी आहे.</p>
            <button type="button" onclick="openRoleModal()" class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">
              खजिनदार / अध्यक्ष लॉगिन करा
            </button>
          </div>
        `;
      }
      const m = computeMetrics();
      const mb = computeKhajanchiModeBreakdown();
      const payStatuses = ['बाकी', 'आगाऊ दिले', 'पूर्ण भरले'];
      const totalDueExpenses = Math.max(0, m.totalActual - m.totalAdvance);

      // Donation purpose breakdown
      const donList = state.registrations.donations || [];
      const byPurpose = (kw) => donList.filter(d => d.status === 'Paid' && String(d.purpose || '').includes(kw)).reduce((s, d) => s + (Number(d.amount) || 0), 0);
      const schoolDon = byPurpose('School Students');
      const giftsDon = byPurpose('Participants Gifts');
      const laniDon = byPurpose('Haldi Kunku');
      const generalDon = Math.max(0, m.donationsPaid - (schoolDon + giftsDon + laniDon));

      const rowsHtml = state.budget.expenses.map((ex, i) => {
        const due = (Number(ex.actual) || 0) - (Number(ex.advance) || 0);
        return `
          <tr class="border-b border-gray-200 hover:bg-gray-50/70">
            <td class="py-2.5 px-2.5 text-xs text-gray-500">${i + 1}</td>
            <td class="py-2.5 px-2.5 min-w-[160px]">
              <input type="text" value="${esc(ex.category)}"
                onchange="updateExpense('${ex.id}', 'category', this.value)"
                class="w-full px-2 py-1 text-xs font-medium bg-white border border-gray-300 rounded" />
            </td>
            <td class="py-2.5 px-2.5 min-w-[140px]">
              <input type="text" value="${esc(ex.vendor)}" placeholder="विक्रेता / तपशील"
                oninput="updateExpense('${ex.id}', 'vendor', this.value, false)"
                class="w-full px-2 py-1 text-xs bg-white border border-gray-300 rounded" />
            </td>
            <td class="py-2.5 px-2.5 w-28">
              <input type="text" value="${esc(ex.voucherNo || '')}" placeholder="बिल/व्हाउचर क्र."
                oninput="updateExpense('${ex.id}', 'voucherNo', this.value, false)"
                class="w-full px-2 py-1 text-xs font-mono bg-white border border-gray-300 rounded" />
            </td>
            <td class="py-2.5 px-2.5 w-28">
              <select onchange="updateExpense('${ex.id}', 'paymentMode', this.value)"
                class="w-full px-2 py-1 text-xs bg-white border border-gray-300 rounded">
                ${['Cash', 'UPI', 'Bank Transfer', 'Cheque'].map(pm => `<option value="${pm}" ${(ex.paymentMode || 'Cash') === pm ? 'selected' : ''}>${pm}</option>`).join('')}
              </select>
            </td>
            <td class="py-2.5 px-2.5 w-28">
              <input type="number" min="0" value="${ex.estimated}"
                onchange="updateExpense('${ex.id}', 'estimated', Number(this.value) || 0)"
                class="w-full px-2 py-1 text-xs text-right bg-white border border-gray-300 rounded" />
            </td>
            <td class="py-2.5 px-2.5 w-28">
              <input type="number" min="0" value="${ex.actual}"
                onchange="updateExpense('${ex.id}', 'actual', Number(this.value) || 0)"
                class="w-full px-2 py-1 text-xs text-right bg-white border border-gray-300 rounded" />
            </td>
            <td class="py-2.5 px-2.5 w-28">
              <input type="number" min="0" value="${ex.advance}"
                onchange="updateExpense('${ex.id}', 'advance', Number(this.value) || 0)"
                class="w-full px-2 py-1 text-xs text-right bg-white border border-gray-300 rounded" />
            </td>
            <td class="py-2.5 px-2.5 text-right text-xs font-semibold ${due > 0 ? 'text-red-700' : 'text-emerald-700'}">
              ${formatINR(due)}
            </td>
            <td class="py-2.5 px-2.5 w-32">
              <select onchange="updateExpense('${ex.id}', 'status', this.value)"
                class="w-full px-2 py-1 text-xs font-semibold rounded border ${getStatusBadgeClass(ex.status)}">
                ${payStatuses.map(s => `<option value="${s}" ${ex.status === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </td>
            <td class="py-2.5 px-2 text-right whitespace-nowrap space-x-1">
              <label title="${ex.billImg ? 'बिल फोटो बदलवा (Uploaded)' : 'खर्चाचे बिल अपलोड करा'}" class="inline-block cursor-pointer px-2 py-1 text-[11px] font-semibold rounded border ${ex.billImg ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100'}">
                ${ex.billImg ? '📎 बिल ✔' : '📎 बिल'}
                <input type="file" accept="image/*" class="hidden" onchange="uploadExpenseBillImage('${ex.id}', this)" />
              </label>
              <button type="button" onclick="openExpenseVoucherModal('${ex.id}')" title="डिजिटल पेमेंट व्हाउचर पहा व प्रिंट करा" class="px-2 py-1 text-[11px] font-semibold text-navy bg-navy-subtle border border-navy/25 rounded hover:bg-navy hover:text-white transition">
                🧾 व्हाउचर
              </button>
              <button type="button" onclick="deleteExpense('${ex.id}')" class="text-xs text-red-600 hover:bg-red-50 px-1.5 py-1 rounded">✕</button>
            </td>
          </tr>
        `;
      }).join('');

      return `
        <div class="space-y-6">
          <!-- HEADER -->
          <div class="mod-page-header">
            <div class="flex items-center gap-3">
              <span class="mod-icon-badge">💰</span>
              <div>
                <h2 class="text-lg sm:text-xl font-bold text-navy">४. अंदाजपत्रक व संपूर्ण आर्थिक हिशेब (Khajanchi Hub)</h2>
                <p class="text-xs text-gray-500 mt-0.5">उत्पन्न, खर्च, UPI/Cash हिशेब, कार्यकर्ता संकलन व सानुकूल प्रिंट पर्याय एकाच ठिकाणी.</p>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" onclick="exportBackup()" class="px-3 py-1.5 text-xs font-semibold text-gray-700 bg-white border border-gray-300 rounded-full hover:bg-gray-100 transition">
                ⬇ बॅकअप (JSON)
              </button>
              <button type="button" onclick="openPrintOptionsModal('budget')" class="px-4 py-2 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light shadow-xs transition">
                🖨️ सानुकूल प्रिंट पर्याय (Custom Print)
              </button>
            </div>
          </div>

          <!-- KHAJANCHI DIRECT PRINT TOOLBAR (PRINT IN ANY FORMAT NEEDED) -->
          <section class="p-4 rounded-xl border border-navy/25 bg-navy-subtle/60 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-xs sm:text-sm font-bold text-navy">🖨️ खजिनदार प्रिंट सेंटर — हव्या त्या पद्धतीने हिशेब प्रिंट करा:</h3>
                <p class="text-[11px] text-gray-600">खालीलपैकी कोणताही अहवाल थेट १-क्लिकमध्ये प्रिंट करा किंवा 'सानुकूल प्रिंट' मधून फिल्टर लावा.</p>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              <button type="button" onclick="printKhajanchiPreset('complete')"
                class="px-3 py-2 text-xs font-bold text-white bg-navy rounded-lg hover:bg-navy-light text-left shadow-xs transition">
                🖨️ १. संपूर्ण आर्थिक हिशेब<br/>
                <span class="text-[10px] font-normal text-white/85">उत्पन्न + खर्च + कार्यकर्ता सारांश</span>
              </button>
              <button type="button" onclick="printSingleModule('karyakarta_collections')"
                class="px-3 py-2 text-xs font-bold text-emerald-900 bg-emerald-100 border border-emerald-300 rounded-lg hover:bg-emerald-200 text-left transition">
                🖨️ २. कार्यकर्तानिहाय संकलन<br/>
                <span class="text-[10px] font-normal text-emerald-800">पावती क्र., रक्कम, UPI/Cash, जमा-बाकी</span>
              </button>
              <button type="button" onclick="printKhajanchiPreset('registers')"
                class="px-3 py-2 text-xs font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 text-left transition">
                🖨️ ३. वर्गणी व देणगी रजिस्टर<br/>
                <span class="text-[10px] font-normal text-indigo-800">सर्व पावत्यांची संपूर्ण यादी</span>
              </button>
              <button type="button" onclick="printSingleModule('budget')"
                class="px-3 py-2 text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 text-left transition">
                🖨️ ४. फक्त खर्च व आगाऊ पत्रक<br/>
                <span class="text-[10px] font-normal text-amber-800">अंदाजित, प्रत्यक्ष, आगाऊ व देणे बाकी</span>
              </button>
            </div>
          </section>

          <!-- PRIMARY FINANCIAL KPI CARDS -->
          <div class="grid grid-cols-2 lg:grid-cols-6 gap-2.5 sm:gap-3">
            <div class="ufx-card p-3.5 rounded-lg border border-amber-300 bg-amber-50/70">
              <div class="text-[11px] text-amber-900 font-semibold">मागील वर्षीची शिल्लक</div>
              <div class="text-lg sm:text-xl font-bold text-amber-900 mt-1">${formatINR(m.previousYearBalance)}</div>
              <div class="text-[10px] text-amber-800 mt-0.5">Opening Balance</div>
            </div>
            <div class="ufx-card p-3.5 rounded-lg border border-navy/20 bg-navy-subtle/50">
              <div class="text-[11px] text-navy font-semibold">वर्गणी जमा (Paid)</div>
              <div class="text-lg sm:text-xl font-bold text-navy mt-1">${formatINR(m.varganiPaid)}</div>
              <div class="text-[10px] text-amber-800 mt-0.5">बाकी: ${formatINR(m.varganiPending)}</div>
            </div>
            <div class="ufx-card p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/60">
              <div class="text-[11px] text-emerald-900 font-semibold">देणगी + इतर जमा</div>
              <div class="text-lg sm:text-xl font-bold text-emerald-800 mt-1">${formatINR(m.donationsPaid + m.otherDonations)}</div>
              <div class="text-[10px] text-amber-800 mt-0.5">बाकी: ${formatINR(m.donationsPending)}</div>
            </div>
            <div class="ufx-card p-3.5 rounded-lg border border-gold/25 bg-white">
              <div class="text-[11px] text-gray-500 font-semibold">एकूण उपलब्ध निधी</div>
              <div class="text-lg sm:text-xl font-bold text-emerald-700 mt-1">${formatINR(m.totalIncome)}</div>
              <div class="text-[10px] text-gray-500 mt-0.5">मागील + चालू जमा</div>
            </div>
            <div class="ufx-card p-3.5 rounded-lg border border-gold/25 bg-white">
              <div class="text-[11px] text-gray-500 font-semibold">प्रत्यक्ष खर्च (Actual)</div>
              <div class="text-lg sm:text-xl font-bold text-navy mt-1">${formatINR(m.totalActual)}</div>
              <div class="text-[10px] text-gray-500 mt-0.5">आगाऊ: ${formatINR(m.totalAdvance)} • देणे: ${formatINR(totalDueExpenses)}</div>
            </div>
            <div class="col-span-2 lg:col-span-1 ufx-card p-3.5 rounded-lg border border-gold/25 bg-white">
              <div class="text-[11px] text-gray-500 font-semibold">निव्वळ शिल्लक (Net)</div>
              <div class="text-lg sm:text-xl font-bold ${m.netBalance >= 0 ? 'text-emerald-700' : 'text-red-700'} mt-1">${formatINR(m.netBalance)}</div>
              <div class="text-[10px] text-gray-500 mt-0.5">एकूण निधी − प्रत्यक्ष खर्च</div>
            </div>
          </div>

          <!-- PAYMENT MODE & KARYAKARTA CASH RECONCILIATION -->
          <section class="p-4 rounded-xl border border-stone-200 bg-stone-50/80 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs sm:text-sm font-bold text-navy">💳 व्यवहार माध्यम व रोकड ताळमेळ (UPI / Cash / Bank Reconciliation)</h3>
              <span class="text-[11px] text-gray-500">जमा वर्गणी व जमा देणगी यांनुसार</span>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
              <div class="p-3 rounded-lg bg-indigo-50 border border-indigo-200">
                <div class="text-indigo-900 font-medium">📱 एकूण UPI संकलन</div>
                <div class="text-base sm:text-lg font-bold text-indigo-950 mt-0.5">${formatINR(mb.totalUpi)}</div>
                <div class="text-[10px] text-indigo-700">वर्गणी: ${formatINR(mb.varganiUpi)} • देणगी: ${formatINR(mb.donUpi)}</div>
              </div>
              <div class="p-3 rounded-lg bg-amber-50 border border-amber-200">
                <div class="text-amber-900 font-medium">💵 एकूण रोख (Cash)</div>
                <div class="text-base sm:text-lg font-bold text-amber-950 mt-0.5">${formatINR(mb.totalCash)}</div>
                <div class="text-[10px] text-amber-800">वर्गणी: ${formatINR(mb.varganiCash)} • देणगी: ${formatINR(mb.donCash)}</div>
              </div>
              <div class="p-3 rounded-lg bg-white border border-gray-200">
                <div class="text-gray-600 font-medium">🏦 बँक / चेक (Other)</div>
                <div class="text-base sm:text-lg font-bold text-gray-900 mt-0.5">${formatINR(mb.totalOther)}</div>
                <div class="text-[10px] text-gray-500">Bank Transfer / Cheque</div>
              </div>
              <div class="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <div class="text-emerald-900 font-medium">🤝 खजिनदाराकडे जमा</div>
                <div class="text-base sm:text-lg font-bold text-emerald-900 mt-0.5">${formatINR(mb.depTotal)}</div>
                <div class="text-[10px] text-emerald-800">UPI: ${formatINR(mb.depUpi)} • Cash: ${formatINR(mb.depCash)}</div>
              </div>
              <div class="col-span-2 sm:col-span-1 p-3 rounded-lg ${mb.pendingWithKaryakartas > 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'} border">
                <div class="${mb.pendingWithKaryakartas > 0 ? 'text-red-900' : 'text-emerald-900'} font-medium">⏳ कार्यकर्त्यांकडे बाकी</div>
                <div class="text-base sm:text-lg font-bold ${mb.pendingWithKaryakartas > 0 ? 'text-red-700' : 'text-emerald-800'} mt-0.5">${formatINR(mb.pendingWithKaryakartas)}</div>
                <div class="text-[10px] text-gray-600">एकूण संकलन − जमा</div>
              </div>
            </div>
          </section>

          <!-- KARYAKARTA-WISE COLLECTION & DEPOSIT LEDGER (FULL ACCESS FOR KHAJANCHI) -->
          ${buildKaryakartaSummaryHTML()}

          <!-- PREVIOUS YEAR BALANCE & OTHER DONATIONS INPUTS -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div class="p-3.5 rounded border border-amber-200 bg-amber-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <div class="text-xs sm:text-sm font-bold text-amber-900">
                  मागील वर्षीची शिल्लक / बाकी रक्कम (Previous Year Balance ₹):
                </div>
                <div class="text-[11px] text-amber-800">मागील संमेलनाची शिल्लक रक्कम येथे टाका (हिशेबात आपोआप जमा होईल)</div>
              </div>
              <input type="number" value="${state.budget.previousYearBalance || 0}"
                onchange="updatePreviousYearBalance(Number(this.value) || 0)"
                class="w-full sm:w-40 px-3 py-1.5 text-sm font-bold text-right bg-white border border-amber-300 rounded focus:outline-none focus:border-navy shrink-0" />
            </div>

            <div class="p-3.5 rounded border border-gray-200 bg-gray-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <div class="text-xs sm:text-sm font-medium text-gray-800">
                  इतर देणग्या / प्रायोजकत्व उत्पन्न (Other Donations ₹):
                </div>
                <div class="text-[11px] text-gray-500">वर्गणी व देणगी पावती व्यतिरिक्त इतर जमा</div>
              </div>
              <input type="number" min="0" value="${state.budget.otherDonations}"
                onchange="updateOtherDonations(Number(this.value) || 0)"
                class="w-full sm:w-40 px-3 py-1.5 text-sm font-semibold text-right bg-white border border-gray-300 rounded focus:outline-none focus:border-navy shrink-0" />
            </div>
          </div>

          <!-- INCOME SOURCE BREAKDOWN TABLE -->
          <section class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-sm sm:text-base font-bold text-navy">अ) उत्पन्न स्रोतनिहाय तपशील (Income Statement)</h3>
              <button type="button" onclick="printSingleModule('income_summary')"
                class="px-3 py-1 text-xs font-semibold text-navy bg-navy-subtle border border-navy/25 rounded-full hover:bg-navy hover:text-white transition">
                🖨️ उत्पन्न पत्रक प्रिंट
              </button>
            </div>
            <div class="overflow-x-auto border border-gray-200 rounded">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-gray-50 border-b border-gray-200 font-semibold text-gray-700">
                  <tr>
                    <th class="py-2 px-3">#</th>
                    <th class="py-2 px-3">उत्पन्नाचा स्रोत (Income Source)</th>
                    <th class="py-2 px-3">तपशील</th>
                    <th class="py-2 px-3 text-right">बाकी रक्कम (Pending)</th>
                    <th class="py-2 px-3 text-right">प्रत्यक्ष जमा (Received ₹)</th>
                  </tr>
                </thead>
                <tbody class="bg-white divide-y divide-gray-100">
                  <tr>
                    <td class="py-2 px-3 text-gray-500">1</td>
                    <td class="py-2 px-3 font-semibold">मागील वर्षीची शिल्लक (Opening Balance)</td>
                    <td class="py-2 px-3 text-gray-600">मागील संमेलनाची बाकी शिल्लक</td>
                    <td class="py-2 px-3 text-right text-gray-400">—</td>
                    <td class="py-2 px-3 text-right font-bold text-amber-900">${formatINR(m.previousYearBalance)}</td>
                  </tr>
                  <tr>
                    <td class="py-2 px-3 text-gray-500">2</td>
                    <td class="py-2 px-3 font-semibold">संमेलन वर्गणी व अतिरिक्त पास (Vargani)</td>
                    <td class="py-2 px-3 text-gray-600">भरले: ${(state.registrations.vargani || []).filter(v => v.status === 'Paid').length} पावत्या • व्यक्ती: ${m.totalHeadcount}</td>
                    <td class="py-2 px-3 text-right text-amber-700">${formatINR(m.varganiPending)}</td>
                    <td class="py-2 px-3 text-right font-bold text-navy">${formatINR(m.varganiPaid)}</td>
                  </tr>
                  <tr>
                    <td class="py-2 px-3 text-gray-500">3</td>
                    <td class="py-2 px-3 font-semibold">देणगी — शालेय विद्यार्थी मदत</td>
                    <td class="py-2 px-3 text-gray-600">विद्यार्थी गुणगौरव व बक्षिसे</td>
                    <td class="py-2 px-3 text-right text-gray-400">—</td>
                    <td class="py-2 px-3 text-right font-semibold">${formatINR(schoolDon)}</td>
                  </tr>
                  <tr>
                    <td class="py-2 px-3 text-gray-500">4</td>
                    <td class="py-2 px-3 font-semibold">देणगी — सहभागी भेटवस्तू (Gifts)</td>
                    <td class="py-2 px-3 text-gray-600">सांस्कृतिक व कार्यक्रम भेटवस्तू</td>
                    <td class="py-2 px-3 text-right text-gray-400">—</td>
                    <td class="py-2 px-3 text-right font-semibold">${formatINR(giftsDon)}</td>
                  </tr>
                  <tr>
                    <td class="py-2 px-3 text-gray-500">5</td>
                    <td class="py-2 px-3 font-semibold">देणगी — हळदीकुंकू व लाणी</td>
                    <td class="py-2 px-3 text-gray-600">महिला व लाणी कार्यक्रम निधी</td>
                    <td class="py-2 px-3 text-right text-gray-400">—</td>
                    <td class="py-2 px-3 text-right font-semibold">${formatINR(laniDon)}</td>
                  </tr>
                  <tr>
                    <td class="py-2 px-3 text-gray-500">6</td>
                    <td class="py-2 px-3 font-semibold">देणगी — इतर / सामान्य देणग्या</td>
                    <td class="py-2 px-3 text-gray-600">सदस्य व हितचिंतक देणगी</td>
                    <td class="py-2 px-3 text-right text-amber-700">${formatINR(m.donationsPending)}</td>
                    <td class="py-2 px-3 text-right font-semibold">${formatINR(generalDon)}</td>
                  </tr>
                  <tr>
                    <td class="py-2 px-3 text-gray-500">7</td>
                    <td class="py-2 px-3 font-semibold">इतर प्रायोजकत्व / जमा (Other Donations)</td>
                    <td class="py-2 px-3 text-gray-600">जाहिरात / विशेष प्रायोजकत्व</td>
                    <td class="py-2 px-3 text-right text-gray-400">—</td>
                    <td class="py-2 px-3 text-right font-semibold">${formatINR(m.otherDonations)}</td>
                  </tr>
                </tbody>
                <tfoot class="bg-emerald-50/80 border-t-2 border-emerald-200 font-bold text-xs">
                  <tr>
                    <td colspan="3" class="py-2.5 px-3 text-right text-emerald-950">एकूण उपलब्ध निधी (Total Available Income):</td>
                    <td class="py-2.5 px-3 text-right text-amber-800">${formatINR(m.varganiPending + m.donationsPending)}</td>
                    <td class="py-2.5 px-3 text-right text-emerald-800 text-sm">${formatINR(m.totalIncome)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <!-- EXPENSE TABLE -->
          <section class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-sm sm:text-base font-bold text-navy">ब) संमेलन खर्च व आगाऊ तपशील (Expenses & Advance Statement)</h3>
              <button type="button" onclick="printSingleModule('budget')"
                class="px-3 py-1 text-xs font-semibold text-navy bg-navy-subtle border border-navy/25 rounded-full hover:bg-navy hover:text-white transition">
                🖨️ खर्च पत्रक प्रिंट
              </button>
            </div>
            <div class="table-scroll-hint text-[11px] text-gray-400 text-right mb-1">← तक्ता डावीकडे-उजवीकडे स्क्रोल करा →</div>
            <div class="overflow-x-auto border border-gray-200 rounded">
              <table class="w-full text-left border-collapse">
                <thead class="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                  <tr>
                    <th class="py-2.5 px-2.5">#</th>
                    <th class="py-2.5 px-2.5">खर्चाचा विषय (Category)</th>
                    <th class="py-2.5 px-2.5">विक्रेता / तपशील</th>
                    <th class="py-2.5 px-2.5">व्हाउचर/बिल क्र.</th>
                    <th class="py-2.5 px-2.5">माध्यम</th>
                    <th class="py-2.5 px-2.5 text-right">अंदाजित (₹)</th>
                    <th class="py-2.5 px-2.5 text-right">प्रत्यक्ष (₹)</th>
                    <th class="py-2.5 px-2.5 text-right">आगाऊ (₹)</th>
                    <th class="py-2.5 px-2.5 text-right">देणे बाकी</th>
                    <th class="py-2.5 px-2.5">स्थिती</th>
                    <th class="py-2.5 px-2 text-right">बिल / व्हाउचर</th>
                  </tr>
                </thead>
                <tbody class="bg-white">
                  ${rowsHtml}
                </tbody>
                <tfoot class="bg-stone-100 border-t-2 border-stone-300 text-xs font-bold">
                  <tr>
                    <td colspan="5" class="py-2.5 px-2.5 text-right text-gray-800">एकूण खर्च बेरीज (Total Expenses):</td>
                    <td class="py-2.5 px-2.5 text-right text-gray-800">${formatINR(m.totalEstimated)}</td>
                    <td class="py-2.5 px-2.5 text-right text-navy">${formatINR(m.totalActual)}</td>
                    <td class="py-2.5 px-2.5 text-right text-amber-900">${formatINR(m.totalAdvance)}</td>
                    <td class="py-2.5 px-2.5 text-right ${totalDueExpenses > 0 ? 'text-red-700' : 'text-emerald-700'}">${formatINR(totalDueExpenses)}</td>
                    <td colspan="2" class="py-2.5 px-2.5"></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <!-- ADD EXPENSE PANEL -->
          <div class="p-4 rounded border border-gray-200 bg-gray-50">
            <h3 class="text-sm font-bold text-navy mb-2.5">+ नवीन खर्च जोडा (Add Expense Item)</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <input id="ex-cat" type="text" placeholder="खर्चाचा विषय *" onkeydown="if(event.key==='Enter') addExpense()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="ex-ven" type="text" placeholder="विक्रेता / तपशील" onkeydown="if(event.key==='Enter') addExpense()" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="ex-est" type="number" min="0" placeholder="अंदाजित ₹" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <input id="ex-act" type="number" min="0" placeholder="प्रत्यक्ष ₹" class="px-2.5 py-2 text-xs bg-white border border-gray-300 rounded" />
              <button type="button" onclick="addExpense()" class="px-4 py-2 text-xs font-semibold text-white bg-navy rounded hover:bg-navy-light">+ खर्च जोडा</button>
            </div>
          </div>
        </div>
      `;
    }

    function printKhajanchiPreset(presetType) {
      if (presetType === 'complete') {
        activePrintSections = ['income_summary', 'budget', 'karyakarta_collections'];
      } else if (presetType === 'registers') {
        activePrintSections = ['vargani', 'donations'];
      } else {
        activePrintSections = ['budget'];
      }
      printMode = 'report';
      buildPrintReport();
      setTimeout(() => window.print(), 80);
    }

    function moveCulturalItem(index, delta) {
      if (!canManageCommitteeSection('cultural')) {
        showToast('फक्त सांस्कृतिक समिती जबाबदार कार्यकर्ता (किंवा अध्यक्ष) क्रम बदलू शकतात.', true);
        return;
      }
      const list = state.registrations.cultural || [];
      const target = index + delta;
      if (target < 0 || target >= list.length) return;
      const temp = list[index];
      list[index] = list[target];
      list[target] = temp;
      saveState();
      renderAll();
      showToast('सांस्कृतिक कार्यक्रमाचा क्रम अपडेट झाला');
    }

    // ==================== BACKUP EXPORT / IMPORT / AUTHORISED RESET ====================
    const LAST_BACKUP_META_KEY = 'smm_sammelan_2027_last_backup_iso';
    function refreshBackupStatusBadge() {
      const badgeEl = document.getElementById('sidebar-backup-badge');
      if (!badgeEl) return;
      try {
        const rawIso = localStorage.getItem(LAST_BACKUP_META_KEY);
        if (!rawIso) {
          badgeEl.textContent = '💾 शेवटचा JSON बॅकअप: अद्याप घेतलेला नाही';
          badgeEl.className = 'pt-1.5 border-t border-stone-200/70 text-[10px] text-amber-800 font-semibold';
          return;
        }
        const dt = new Date(rawIso);
        const daysOld = Math.floor((Date.now() - dt.getTime()) / (1000 * 60 * 60 * 24));
        const fmt = dt.toLocaleString('mr-IN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        if (daysOld >= 7) {
          badgeEl.textContent = `⚠️ JSON बॅकअप जुना (${daysOld} दिवस): ${fmt}`;
          badgeEl.className = 'pt-1.5 border-t border-stone-200/70 text-[10px] text-red-700 font-bold';
        } else {
          badgeEl.textContent = `✔ शेवटचा JSON बॅकअप: ${fmt}`;
          badgeEl.className = 'pt-1.5 border-t border-stone-200/70 text-[10px] text-emerald-700 font-semibold';
        }
      } catch (e) {}
    }

    function exportBackup() {
      try { localStorage.setItem(LAST_BACKUP_META_KEY, new Date().toISOString()); } catch (e) {}
      refreshBackupStatusBadge();
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `SMM_Trust_All_Sammelans_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('बॅकअप JSON फाईल डाउनलोड झाली');
    }

    function importBackup(event) {
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function (e) {
        try {
          const parsed = JSON.parse(e.target.result);
          if (!parsed.committees || !parsed.tasks) {
            throw new Error('Invalid structure');
          }
          const def = getDefaultState();
          state = {
            ...def,
            ...parsed,
            filters: { ...def.filters, ...(parsed.filters || {}) },
            orgLeadership: { ...def.orgLeadership, ...(parsed.orgLeadership || {}) },
            registrations: { ...def.registrations, ...(parsed.registrations || {}) },
            deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
            usedReceiptNos: Array.isArray(parsed.usedReceiptNos) ? parsed.usedReceiptNos : [],
            usedPassCodes: Array.isArray(parsed.usedPassCodes) ? parsed.usedPassCodes : [],
            securityPins: { ...def.securityPins, ...(parsed.securityPins || {}) },
            budget: { ...def.budget, ...(parsed.budget || {}) },
            postEventReview: { ...def.postEventReview, ...(parsed.postEventReview || {}) },
            trustDetails: {
              ...def.trustDetails,
              ...(parsed.trustDetails || {}),
              trustNameEnglish: 'Sindhudurg Mitra Mandal Trust',
              regNo: 'GUJ/23664/AHMEDABAD',
              societyRegNo: 'F/23245/Ahmedabad',
              societyRegDate: '30/10/2026',
              issueDate: '30/10/2026'
            }
          };
          saveState();
          renderAll();
          showToast('बॅकअप यशस्वीरित्या रिस्टोअर झाला');
        } catch (err) {
          showToast('चुकीची JSON बॅकअप फाईल आहे', true);
        }
        event.target.value = '';
      };
      reader.readAsText(file);
    }

    function openResetModal() {
      document.getElementById('reset-pin-input').value = '';
      document.getElementById('reset-text-input').value = '';
      const errEl = document.getElementById('reset-error-msg');
      errEl.textContent = '';
      errEl.classList.add('hidden');

      const modal = document.getElementById('reset-auth-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      document.getElementById('reset-pin-input').focus();
    }

    function closeResetModal() {
      const modal = document.getElementById('reset-auth-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function confirmAuthorizedReset() {
      const enteredPin = document.getElementById('reset-pin-input').value.trim();
      const enteredText = document.getElementById('reset-text-input').value.trim();
      const errEl = document.getElementById('reset-error-msg');

      if (enteredPin !== getAdminPin()) {
        errEl.textContent = 'चुकीचा Admin PIN! फक्त अधिकृत व्यक्तीच डेटा रीसेट करू शकते.';
        errEl.classList.remove('hidden');
        return;
      }

      if (enteredText !== 'RESET') {
        errEl.textContent = 'पुष्टीसाठी मोठ्या अक्षरात RESET टाईप करा.';
        errEl.classList.remove('hidden');
        return;
      }

      // Safety: Reset chya aadhi aapoap backup download kara
      exportBackup();

      // Collect all existing dynamic IDs as tombstones so Drive sync does not bring back old data
      const allOldIds = new Set(Array.isArray(state.deletedIds) ? state.deletedIds : []);
      ['vargani', 'donations', 'students', 'cultural', 'sweetDonors', 'seniorCitizens'].forEach(k => {
        (state.registrations && state.registrations[k] || []).forEach(x => { if (x && x.id) allOldIds.add(x.id); });
      });
      (state.karyakartaDeposits || []).forEach(x => { if (x && x.id) allOldIds.add(x.id); });
      (state.escalations || []).forEach(x => { if (x && x.id) allOldIds.add(x.id); });

      const preservedPins = state.securityPins ? { ...state.securityPins } : getDefaultState().securityPins;
      state = getDefaultState();
      state.deletedIds = Array.from(allOldIds);
      state.securityPins = preservedPins;
      saveState();
      renderAll();
      closeResetModal();
      showToast('बॅकअप सेव्ह झाला आणि सर्व डेटा कायमचा रीसेट केला गेला');
    }

    function openConfirmModal(title, message, onConfirm) {
      document.getElementById('modal-title').textContent = title;
      document.getElementById('modal-message').textContent = message;
      pendingModalAction = onConfirm;
      const modal = document.getElementById('custom-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeModal() {
      const modal = document.getElementById('custom-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      pendingModalAction = null;
    }

    document.getElementById('modal-confirm-btn').addEventListener('click', () => {
      if (typeof pendingModalAction === 'function') {
        pendingModalAction();
      }
      closeModal();
    });

    // ==================== MODULAR & FINANCIAL PRINT SYSTEM ====================
    let activePrintSections = ['karyakarta_collections'];

    const PRINT_MODULE_CATALOG = [
      {
        id: 'karyakarta_collections',
        group: 'financial',
        title: '१. कार्यकर्तानिहाय संकलन व जमा-बाकी सविस्तर यादी (Karyakarta-wise Collection List)',
        desc: 'प्रत्येक कार्यकर्त्याचे नाव, पावती क्र. (Receipt No.), तारीख, सदस्य नाव, मोबाईल, रक्कम, व्यवहार माध्यम (UPI / Cash / Bank / Cheque), जमा व देणे बाकी हिशेब.',
        roles: ['khajindar', 'admin', 'karyakarta']
      },
      {
        id: 'income_summary',
        group: 'financial',
        title: '२. उत्पन्न स्रोतनिहाय व UPI/Cash ताळमेळ अहवाल (Income & Mode Statement)',
        desc: 'मागील शिल्लक, वर्गणी, हेतूनिहाय देणग्या, इतर जमा, तसेच एकूण UPI, Cash व बँक संकलनाचा संपूर्ण ताळमेळ.',
        roles: ['khajindar', 'admin']
      },
      {
        id: 'budget',
        group: 'financial',
        title: '३. अंदाजपत्रक व खर्च-आगाऊ हिशेब पत्रक (Budget & Expenses Statement)',
        desc: 'खर्चाचा विषय, विक्रेता, अंदाजित खर्च, प्रत्यक्ष खर्च, आगाऊ रक्कम, देणे बाकी व निव्वळ शिल्लक.',
        roles: ['khajindar', 'admin']
      },
      {
        id: 'vargani',
        group: 'financial',
        title: '४. संपूर्ण वर्गणी नोंदणी यादी (Detailed Vargani Register)',
        desc: 'पावती क्र., दिनांक, सदस्याचे नाव, मोबाईल, कुटुंब व्यक्ती, वर्गणी रक्कम, अतिरिक्त पास रक्कम, एकूण रक्कम, माध्यम (UPI/Cash), स्थिती व स्वीकारणारे.',
        roles: ['khajindar', 'admin', 'karyakarta']
      },
      {
        id: 'donations',
        group: 'financial',
        title: '५. संपूर्ण देणगी नोंदणी यादी (Detailed Donations Register)',
        desc: 'पावती क्र., दिनांक, देणगीदाराचे नाव, मोबाईल, देणगीचा हेतू (Purpose), तपशील, रक्कम, माध्यम, स्थिती व स्वीकारणारे.',
        roles: ['khajindar', 'admin', 'karyakarta']
      },
      {
        id: 'memberDirectory',
        group: 'modules',
        title: '६. नोंदणीकृत सदस्य व कुटुंब निर्देशिका (Member & Family Directory)',
        desc: 'कुटुंब प्रमुखाचे नाव, मोबाईल, मूळ गाव/तालुका, अहमदाबाद पत्ता, शिक्षण/व्यवसाय व कुटुंबातील सर्व सदस्यांची नावे.',
        roles: ['khajindar', 'admin', 'karyakarta', 'member']
      },
      {
        id: 'laniPasses',
        group: 'modules',
        title: '७. हळदीकुंकू व लाणी QR पास यादी (Haldi Kunku & Lani Pass Status)',
        desc: 'पावती क्र., सदस्याचे नाव, मोबाईल, एकूण पास संख्या, पास कोड्स व लाणी मिळाल्याची स्थिती.',
        roles: ['khajindar', 'admin', 'karyakarta']
      },
      {
        id: 'students',
        group: 'modules',
        title: '८. विद्यार्थी गुणगौरव यादी (Students Felicitation List)',
        desc: 'विद्यार्थ्याचे नाव, पालकांचे नाव, परीक्षा (१०वी/१२वी/डिग्री), टक्केवारी, गुणपत्रिका व भेटवस्तू स्थिती.',
        roles: ['khajindar', 'admin', 'karyakarta', 'member']
      },
      {
        id: 'cultural',
        group: 'modules',
        title: '९. सांस्कृतिक कार्यक्रम यादी (Cultural Program Lineup)',
        desc: 'सादरीकरण क्रम, कलाकार/ग्रुप नाव, प्रकार, गाण्याचे नाव, कालावधी (मिनिटे), ट्रॅक स्थिती व संपर्क.',
        roles: ['khajindar', 'admin', 'karyakarta', 'member']
      },
      {
        id: 'sweetDonors',
        group: 'modules',
        title: '१०. स्वीट बॅनर देणगीदार यादी (Sweet Donors Banner List)',
        desc: 'बॅनरसाठी अचूक देणगीदाराचे नाव, रक्कम/मिठाई तपशील व नाव तपासणी स्थिती.',
        roles: ['khajindar', 'admin', 'karyakarta', 'member']
      },
      {
        id: 'seniorCitizens',
        group: 'modules',
        title: '११. वरिष्ठ नागरिक सत्कार यादी (Senior Citizens Felicitation List)',
        desc: 'वरिष्ठ नागरिकाचे नाव, वय, मूळ गाव/तालुका, मोबाईल, विशेष परिचय व सत्कार स्थिती.',
        roles: ['khajindar', 'admin', 'karyakarta', 'member']
      },
      {
        id: 'committees',
        group: 'modules',
        title: '१२. कमिटी रचना, पदाधिकारी व मंजूर कार्यकर्ता यादी (Leadership & Committees)',
        desc: 'मुख्य पदाधिकारी, मंजूर कार्यकर्ते व सर्व ५ कमिट्यांचे सीनियर-तरुण सदस्य व संपर्क.',
        roles: ['khajindar', 'admin', 'karyakarta', 'member']
      }
    ];

    function getAllowedPrintModules() {
      const role = userSession.role || 'member';
      return PRINT_MODULE_CATALOG.filter(m => m.roles.includes(role));
    }

    function openPrintOptionsModal(defaultModuleId = null) {
      const modal = document.getElementById('print-options-modal');
      if (!modal) return;

      const allowed = getAllowedPrintModules();
      const finFilterBox = document.getElementById('print-financial-filters');
      const finPresetBtn = document.getElementById('btn-print-sel-fin');
      if (finFilterBox) finFilterBox.classList.toggle('hidden', isMemberRole());
      if (finPresetBtn) finPresetBtn.classList.toggle('hidden', isMemberRole());

      // Populate Karyakarta filter dropdown
      const krkSel = document.getElementById('print-filter-karyakarta');
      if (krkSel) {
        if (isKaryakartaRole()) {
          const myNm = userSession.name || 'स्वतःचे संकलन';
          krkSel.innerHTML = `<option value="${esc(myNm)}">${esc(myNm)} (फक्त स्वतःचे संकलन)</option>`;
        } else {
          const namesMap = new Map();
          (state.karyakartas || []).forEach(k => {
            const nm = String(k.name || '').trim();
            if (nm && !namesMap.has(nm.toLowerCase())) namesMap.set(nm.toLowerCase(), nm);
          });
          (state.registrations.vargani || []).forEach(v => {
            const nm = String(v.receiverName || '').trim();
            if (nm && !namesMap.has(nm.toLowerCase())) namesMap.set(nm.toLowerCase(), nm);
          });
          (state.registrations.donations || []).forEach(d => {
            const nm = String(d.receiverName || '').trim();
            if (nm && !namesMap.has(nm.toLowerCase())) namesMap.set(nm.toLowerCase(), nm);
          });
          (state.karyakartaDeposits || []).forEach(dep => {
            const nm = String(dep.karyakartaName || '').trim();
            if (nm && !namesMap.has(nm.toLowerCase())) namesMap.set(nm.toLowerCase(), nm);
          });
          const sortedNames = Array.from(namesMap.values()).sort((a, b) => a.localeCompare(b));
          krkSel.innerHTML = `<option value="ALL">सर्व कार्यकर्ता एकत्रित (All - ${sortedNames.length})</option>` +
            sortedNames.map(nm => `<option value="${esc(nm)}">${esc(nm)}</option>`).join('');
        }
      }

      // Auto-select relevant module based on active page/tab if not explicitly passed
      let autoId = defaultModuleId;
      if (!autoId) {
        if (isMemberRole()) {
          autoId = 'memberDirectory';
        } else if (state.currentPage === 1) {
          autoId = 'memberDirectory';
        } else if (state.currentPage === 2) {
          autoId = 'committees';
        } else if (state.currentPage === 3) {
          autoId = state.regSubTab || 'vargani';
        } else if (state.currentPage === 4) {
          autoId = 'budget';
        } else if (state.currentPage === 5) {
          autoId = 'laniPasses';
        } else if (isKhajindarOrAdmin()) {
          autoId = 'karyakarta_collections';
        } else {
          autoId = allowed[0] ? allowed[0].id : 'memberDirectory';
        }
      }

      const listEl = document.getElementById('print-options-list');
      if (listEl) {
        listEl.innerHTML = allowed.map(mod => {
          const isChecked = mod.id === autoId;
          const isFin = mod.group === 'financial';
          return `
            <div class="flex items-start justify-between gap-3 p-3 rounded-xl border ${isFin ? 'border-emerald-200 bg-emerald-50/30' : 'border-gray-200 bg-gray-50/60'} hover:border-navy transition">
              <label class="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                <input type="checkbox" name="print-mod-chk" value="${mod.id}" ${isChecked ? 'checked' : ''}
                  class="mt-0.5 rounded border-gray-300 text-navy w-4 h-4 shrink-0" />
                <div class="min-w-0">
                  <div class="font-bold text-gray-900 text-xs sm:text-sm">${esc(mod.title)}</div>
                  <div class="text-[11px] text-gray-600 mt-0.5 leading-relaxed">${esc(mod.desc)}</div>
                </div>
              </label>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" onclick="exportSingleModuleExcel('${mod.id}')"
                  class="px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 shadow-xs transition">
                  📊 Excel
                </button>
                <button type="button" onclick="printSingleModule('${mod.id}')"
                  class="px-2.5 py-1.5 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-lg hover:bg-navy hover:text-white transition">
                  🖨️ प्रिंट
                </button>
              </div>
            </div>
          `;
        }).join('');
      }

      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closePrintOptionsModal() {
      const modal = document.getElementById('print-options-modal');
      if (!modal) return;
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    // ==================== EXCEL (.XLSX) EXPORT ENGINE ====================
    function _getActiveKaryakartaFilterForExport() {
      const sel = document.getElementById('print-filter-karyakarta');
      if (isKaryakartaRole()) return String(userSession.name || '').trim();
      const val = sel ? String(sel.value || 'ALL').trim() : 'ALL';
      return val === 'ALL' ? '' : val;
    }

    function _csvEscapeCell(v) {
      const str = String(v == null ? '' : v);
      return '"' + str.replace(/"/g, '""') + '"';
    }

    function _downloadCsvFallback(rows, filenameBase) {
      const csv = '\uFEFF' + rows.map(r => r.map(_csvEscapeCell).join(',')).join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filenameBase}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function buildExcelSheetData(modId) {
      const krkFilter = _getActiveKaryakartaFilterForExport().toLowerCase();
      const matchKrk = (name) => !krkFilter || String(name || '').trim().toLowerCase() === krkFilter;

      if (modId === 'memberDirectory') {
        const list = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
        const rows = [['क्र.', 'कुटुंब प्रमुख', 'मोबाईल', 'विभाग / एरिया', 'मूळ गाव', 'पत्ता', 'एकूण सदस्य', 'कुटुंबातील सदस्य नावे']];
        list.forEach((p, idx) => {
          const fm = Array.isArray(p.familyMembers) ? p.familyMembers : [];
          const fmNames = fm.map(m => `${m.name || ''}${m.relation ? ' (' + m.relation + ')' : ''}`).filter(Boolean).join(', ');
          rows.push([
            idx + 1,
            p.fullName || p.name || '',
            p.mobile || '',
            p.area || '',
            p.gav || p.nativeVillage || '',
            p.address || '',
            1 + fm.length,
            fmNames
          ]);
        });
        return { sheetName: 'Members', rows };
      }

      if (modId === 'vargani') {
        const list = (state.registrations.vargani || []).filter(v => matchKrk(v.receiverName));
        const rows = [['क्र.', 'पावती क्र.', 'तारीख', 'सदस्य नाव', 'मोबाईल', 'रक्कम (₹)', 'पेमेंट पद्धत', 'स्थिती', 'स्वीकारणारा कार्यकर्ता', 'टिप']];
        list.forEach((v, idx) => {
          rows.push([
            idx + 1,
            v.receiptNo || '',
            v.date || '',
            v.name || '',
            v.mobile || '',
            Number(v.totalAmount != null ? v.totalAmount : (v.amount || 0)),
            v.mode || '',
            v.status || '',
            v.receiverName || '',
            v.note || v.remark || ''
          ]);
        });
        return { sheetName: 'Vargani', rows };
      }

      if (modId === 'donations') {
        const list = (state.registrations.donations || []).filter(d => matchKrk(d.receiverName));
        const rows = [['क्र.', 'पावती क्र.', 'तारीख', 'देणगीदार नाव', 'मोबाईल', 'देणगी प्रकार', 'रक्कम (₹)', 'पेमेंट पद्धत', 'स्वीकारणारा कार्यकर्ता', 'टिप']];
        list.forEach((d, idx) => {
          rows.push([
            idx + 1,
            d.receiptNo || '',
            d.date || '',
            d.name || '',
            d.mobile || '',
            d.purpose || d.category || d.type || '',
            Number(d.amount || 0),
            d.mode || '',
            d.receiverName || '',
            d.note || d.remark || ''
          ]);
        });
        return { sheetName: 'Donations', rows };
      }

      if (modId === 'students') {
        const list = state.registrations.students || [];
        const rows = [['क्र.', 'विद्यार्थी नाव', 'पालक नाव', 'परीक्षा / इयत्ता', 'निकाल / टक्केवारी', 'मोबाईल', 'गुणपत्रिका जमा', 'भेट दिली?']];
        list.forEach((st, idx) => {
          rows.push([
            idx + 1,
            st.name || '',
            st.parent || '',
            st.exam || '',
            st.result || '',
            st.mobile || '',
            st.marksheet || '',
            st.gift || ''
          ]);
        });
        return { sheetName: 'Students', rows };
      }

      if (modId === 'cultural') {
        const list = state.registrations.cultural || [];
        const rows = [['क्र.', 'सहभागी नाव', 'कार्यक्रम / कला प्रकार', 'गट / वय', 'मोबाईल', 'टिप']];
        list.forEach((c, idx) => {
          rows.push([
            idx + 1,
            c.name || c.participantName || '',
            c.item || c.program || c.category || c.type || '',
            c.group || c.age || '',
            c.mobile || '',
            c.note || c.notes || c.remark || ''
          ]);
        });
        return { sheetName: 'Cultural', rows };
      }

      if (modId === 'sweetDonors') {
        const list = state.registrations.sweetDonors || [];
        const rows = [['क्र.', 'देणगीदार नाव', 'स्वीट / वस्तू तपशील', 'प्राप्त झाले?']];
        list.forEach((sd, idx) => {
          rows.push([
            idx + 1,
            sd.name || '',
            sd.item || '',
            sd.checked || ''
          ]);
        });
        return { sheetName: 'Sweet_Donors', rows };
      }

      if (modId === 'seniorCitizens') {
        const list = state.registrations.seniorCitizens || [];
        const rows = [['क्र.', 'वरिष्ठ नागरिक नाव', 'वय', 'मूळ गाव', 'मोबाईल', 'सत्कार झाला?', 'टिप']];
        list.forEach((sc, idx) => {
          rows.push([
            idx + 1,
            sc.name || '',
            sc.age || '',
            sc.gav || '',
            sc.mobile || '',
            sc.honoured || '',
            sc.notes || ''
          ]);
        });
        return { sheetName: 'Senior_Citizens', rows };
      }

      if (modId === 'laniPasses') {
        const rows = [['क्र.', 'पावती क्र.', 'पास कोड', 'सदस्य नाव', 'मोबाईल', 'लाणी दिली?', 'वितरित वेळ']];
        let idx = 0;
        (state.registrations.vargani || []).forEach(v => {
          const passes = Array.isArray(v.haldiPasses) ? v.haldiPasses : (Array.isArray(v.laniPasses) ? v.laniPasses : []);
          if (passes.length === 0 && v.passCode) {
            idx++;
            rows.push([idx, v.receiptNo || '', v.passCode, v.name || '', v.mobile || '', v.laniGiven ? 'होय' : 'नाही', v.laniGivenAt || '']);
          } else {
            passes.forEach(p => {
              idx++;
              rows.push([idx, v.receiptNo || '', p.code || p.passCode || '', p.holderName || v.name || '', v.mobile || '', (p.redeemed || p.used || p.given) ? 'होय' : 'नाही', p.redeemedAt || p.givenAt || '']);
            });
          }
        });
        return { sheetName: 'Lani_Passes', rows };
      }

      if (modId === 'committees') {
        const list = state.committees || [];
        const rows = [['क्र.', 'कमिटी नाव', 'कार्यक्षेत्र', 'वरिष्ठ प्रमुख', 'मोबाईल', 'युवा प्रमुख', 'मोबाईल', 'स्वयंसेवक', 'टिप']];
        list.forEach((c, idx) => {
          rows.push([
            idx + 1,
            c.name || '',
            c.scope || '',
            c.seniorName || '',
            c.seniorMobile || '',
            c.youngName || '',
            c.youngMobile || '',
            c.volunteers || '',
            c.notes || ''
          ]);
        });
        return { sheetName: 'Committees', rows };
      }

      if (modId === 'budget') {
        const expenses = (state.budget && Array.isArray(state.budget.expenses)) ? state.budget.expenses : [];
        const rows = [['क्र.', 'खर्च प्रकार', 'विक्रेता / तपशील', 'अंदाजित (₹)', 'प्रत्यक्ष खर्च (₹)', 'आगाऊ (₹)', 'स्थिती']];
        expenses.forEach((e, idx) => {
          rows.push([
            idx + 1,
            e.category || '',
            e.vendor || '',
            Number(e.estimated || 0),
            Number(e.actual || 0),
            Number(e.advance || 0),
            e.status || ''
          ]);
        });
        return { sheetName: 'Budget_Expenses', rows };
      }

      if (modId === 'karyakarta_collections') {
        const map = new Map();
        const getEntry = (raw) => {
          const nm = String(raw || 'अज्ञात').trim() || 'अज्ञात';
          const key = nm.toLowerCase();
          if (!map.has(key)) map.set(key, { name: nm, vargani: 0, donations: 0, deposited: 0 });
          return map.get(key);
        };
        (state.registrations.vargani || []).forEach(v => {
          if (v.status === 'Paid' || !v.status) getEntry(v.receiverName).vargani += Number(v.totalAmount != null ? v.totalAmount : (v.amount || 0));
        });
        (state.registrations.donations || []).forEach(d => {
          getEntry(d.receiverName).donations += Number(d.amount || 0);
        });
        (state.karyakartaDeposits || []).forEach(dep => {
          getEntry(dep.karyakartaName).deposited += Number(dep.amount || 0);
        });
        const rows = [['क्र.', 'कार्यकर्ता नाव', 'वर्गणी (₹)', 'देणगी (₹)', 'एकूण संकलन (₹)', 'खजिनदाराकडे जमा (₹)', 'बाकी रक्कम (₹)']];
        let idx = 0;
        Array.from(map.values()).filter(x => matchKrk(x.name)).sort((a, b) => a.name.localeCompare(b.name)).forEach(x => {
          idx++;
          const total = x.vargani + x.donations;
          rows.push([idx, x.name, x.vargani, x.donations, total, x.deposited, total - x.deposited]);
        });
        return { sheetName: 'Karyakarta_Coll', rows };
      }

      if (modId === 'income_summary') {
        const vTotal = (state.registrations.vargani || []).filter(v => v.status === 'Paid' || !v.status).reduce((s, v) => s + Number(v.totalAmount != null ? v.totalAmount : (v.amount || 0)), 0);
        const dTotal = (state.registrations.donations || []).reduce((s, d) => s + Number(d.amount || 0), 0);
        const prevBal = Number((state.budget && state.budget.previousYearBalance) || 0);
        const otherDon = Number((state.budget && state.budget.otherDonations) || 0);
        const totalExp = ((state.budget && state.budget.expenses) || []).reduce((s, e) => s + Number(e.actual || 0), 0);
        const totalInc = prevBal + vTotal + dTotal + otherDon;
        const rows = [
          ['तपशील', 'रक्कम (₹)'],
          ['मागील वर्षाची शिल्लक', prevBal],
          ['एकूण वर्गणी संकलन', vTotal],
          ['एकूण देणगी संकलन', dTotal],
          ['इतर देणग्या', otherDon],
          ['एकूण जमा (Total Income)', totalInc],
          ['एकूण प्रत्यक्ष खर्च (Total Expense)', totalExp],
          ['निव्वळ शिल्लक (Net Balance)', totalInc - totalExp]
        ];
        return { sheetName: 'Income_Summary', rows };
      }

      return null;
    }

    function _extractTablesFromAppHtml(htmlStr, fallbackTitle) {
      const temp = document.createElement('div');
      temp.innerHTML = htmlStr || '';
      const tables = Array.from(temp.querySelectorAll('table'));
      if (tables.length === 0) return null;

      const allRows = [];
      const merges = [];
      let maxCols = 1;

      const trustName = (state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust';
      const sammelanTitle = (typeof getActiveSammelan === 'function' && getActiveSammelan().title) || '';
      const todayStr = new Date().toLocaleDateString('mr-IN');
      const secHeadingEl = temp.querySelector('h2, h3');
      const secTitle = (secHeadingEl ? secHeadingEl.textContent : fallbackTitle || '').replace(/\s+/g, ' ').trim();

      allRows.push([`${trustName}${sammelanTitle ? ' — ' + sammelanTitle : ''}`]);
      allRows.push([`${secTitle}   |   तारीख: ${todayStr}`]);
      allRows.push([]);

      tables.forEach((tbl, tIdx) => {
        if (tIdx > 0) allRows.push([]);
        // If there is a subheading right before this table inside its wrapper, include it
        let subTitle = '';
        const prevEl = tbl.previousElementSibling || (tbl.parentElement && tbl.parentElement.previousElementSibling);
        if (prevEl && /^H[2-5]$/i.test(prevEl.tagName)) {
          subTitle = prevEl.textContent.replace(/\s+/g, ' ').trim();
          if (subTitle && subTitle !== secTitle) {
            allRows.push([subTitle]);
          }
        }

        const startRow = allRows.length;
        const grid = [];
        const trs = Array.from(tbl.querySelectorAll('tr'));
        trs.forEach((tr, rOffset) => {
          if (!grid[rOffset]) grid[rOffset] = [];
          let cIdx = 0;
          const cells = Array.from(tr.querySelectorAll('th, td'));
          cells.forEach(cell => {
            while (grid[rOffset][cIdx] !== undefined) cIdx++;
            const rawText = (cell.innerText || cell.textContent || '').replace(/\s+/g, ' ').trim();
            const colspan = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10));
            const rowspan = Math.max(1, parseInt(cell.getAttribute('rowspan') || '1', 10));
            // Keep clean numeric value for pure INR/number cells where safe
            let val = rawText;
            const cleanedNum = rawText.replace(/[₹,\s]/g, '');
            if (cleanedNum !== '' && /^-?\d+(\.\d+)?$/.test(cleanedNum) && !/^0\d{5,}$/.test(cleanedNum) && cleanedNum.length < 10) {
              val = Number(cleanedNum);
            }
            grid[rOffset][cIdx] = val;
            for (let dr = 0; dr < rowspan; dr++) {
              if (!grid[rOffset + dr]) grid[rOffset + dr] = [];
              for (let dc = 0; dc < colspan; dc++) {
                if (dr === 0 && dc === 0) continue;
                grid[rOffset + dr][cIdx + dc] = '';
              }
            }
            if (colspan > 1 || rowspan > 1) {
              merges.push({
                s: { r: startRow + rOffset, c: cIdx },
                e: { r: startRow + rOffset + rowspan - 1, c: cIdx + colspan - 1 }
              });
            }
            cIdx += colspan;
            if (cIdx > maxCols) maxCols = cIdx;
          });
        });
        grid.forEach(row => allRows.push(row));
      });

      // Merge top banner title rows across full table width
      if (maxCols > 1) {
        merges.unshift({ s: { r: 1, c: 0 }, e: { r: 1, c: maxCols - 1 } });
        merges.unshift({ s: { r: 0, c: 0 }, e: { r: 0, c: maxCols - 1 } });
      }
      return { rows: allRows, merges, maxCols };
    }

    function _getSheetNameForMod(modId) {
      const names = {
        memberDirectory: 'Member_Directory',
        vargani: 'Vargani',
        donations: 'Donations',
        students: 'Students',
        cultural: 'Cultural',
        sweetDonors: 'Sweet_Donors',
        seniorCitizens: 'Senior_Citizens',
        laniPasses: 'Lani_Passes',
        committees: 'Committees',
        budget: 'Budget_Hisheb',
        karyakarta_collections: 'Karyakarta_Coll',
        income_summary: 'Income_Summary',
        mom: 'MOM'
      };
      return names[modId] || modId;
    }

    function _exportModulesToExcel(modIds, filenameBase) {
      const krkFilter = document.getElementById('print-filter-karyakarta')?.value || 'ALL';
      const statusFilter = document.getElementById('print-filter-status')?.value || 'ALL';
      const modeFilter = document.getElementById('print-filter-mode')?.value || 'ALL';
      const opts = {
        krkFilter: isKaryakartaRole() ? (userSession.name || 'ALL') : krkFilter,
        statusFilter,
        modeFilter
      };

      const sheets = [];
      modIds.forEach(id => {
        const modMeta = (typeof PRINT_MODULE_CATALOG !== 'undefined' ? PRINT_MODULE_CATALOG : []).find(m => m.id === id);
        let built = null;
        if (typeof buildPrintSectionHTML === 'function') {
          try {
            const htmlStr = buildPrintSectionHTML(id, opts);
            built = _extractTablesFromAppHtml(htmlStr, modMeta ? modMeta.title : id);
          } catch (e) {}
        }
        if (built && built.rows && built.rows.length > 0) {
          sheets.push({ sheetName: _getSheetNameForMod(id), rows: built.rows, merges: built.merges || [] });
        } else {
          const fallback = buildExcelSheetData(id);
          if (fallback) sheets.push({ sheetName: fallback.sheetName, rows: fallback.rows, merges: [] });
        }
      });

      if (sheets.length === 0) {
        showToast('Excel साठी किमान एक विभाग निवडा.', true);
        return;
      }
      const dateTag = new Date().toISOString().slice(0, 10);
      const fname = `${filenameBase}_${dateTag}`;

      if (typeof XLSX !== 'undefined' && XLSX.utils && XLSX.writeFile) {
        const wb = XLSX.utils.book_new();
        sheets.forEach(sh => {
          const ws = XLSX.utils.aoa_to_sheet(sh.rows);
          if (sh.merges && sh.merges.length > 0) {
            ws['!merges'] = sh.merges;
          }
          // Auto-size columns reasonably (skip merged banner rows 0-1 so width matches real data columns)
          const colWidths = [];
          sh.rows.forEach((r, rIdx) => {
            if (rIdx <= 1) return;
            r.forEach((cell, cIdx) => {
              const len = String(cell == null ? '' : cell).length;
              colWidths[cIdx] = Math.min(48, Math.max(colWidths[cIdx] || 10, len + 4));
            });
          });
          ws['!cols'] = colWidths.map(w => ({ wch: w }));
          const safeName = sh.sheetName.slice(0, 31).replace(/[\\/?*[\]:]/g, '_');
          XLSX.utils.book_append_sheet(wb, ws, safeName);
        });
        XLSX.writeFile(wb, `${fname}.xlsx`);
        showToast(`✔ App table format मध्ये Excel फाईल (${fname}.xlsx) डाउनलोड झाली!`);
      } else {
        const combinedRows = [];
        sheets.forEach((sh, i) => {
          if (i > 0) combinedRows.push([]);
          sh.rows.forEach(r => combinedRows.push(r));
        });
        _downloadCsvFallback(combinedRows, fname);
        showToast(`✔ CSV फाईल (${fname}.csv) डाउनलोड झाली (Excel मध्ये उघडू शकता)!`);
      }
    }

    function exportSingleModuleExcel(modId) {
      const allowed = getAllowedPrintModules();
      if (!allowed.some(m => m.id === modId)) {
        showToast('तुम्हाला हा विभाग डाउनलोड करण्याची परवानगी नाही.', true);
        return;
      }
      _exportModulesToExcel([modId], `Sindhudurg_${modId}`);
    }

    function exportSelectedModulesExcel() {
      const chks = Array.from(document.querySelectorAll('input[name="print-mod-chk"]:checked'));
      const ids = chks.map(c => c.value).filter(Boolean);
      if (ids.length === 0) {
        showToast('कृपया किमान एक विभाग निवडा.', true);
        return;
      }
      _exportModulesToExcel(ids, ids.length === 1 ? `Sindhudurg_${ids[0]}` : 'Sindhudurg_Trust_Report');
    }

    function selectPrintPreset(preset) {
      const chks = document.querySelectorAll('input[name="print-mod-chk"]');
      chks.forEach(chk => {
        if (preset === 'all') chk.checked = true;
        else if (preset === 'none') chk.checked = false;
        else if (preset === 'financial') {
          chk.checked = ['karyakarta_collections', 'income_summary', 'budget', 'vargani', 'donations'].includes(chk.value);
        }
      });
    }

    function printSingleModule(moduleId) {
      activePrintSections = [moduleId];
      closePrintOptionsModal();
      printMode = 'report';
      buildPrintReport();
      setTimeout(() => window.print(), 80);
    }

    function printSelectedModules() {
      const selected = Array.from(document.querySelectorAll('input[name="print-mod-chk"]:checked')).map(el => el.value);
      if (selected.length === 0) {
        showToast('कृपया प्रिंट करण्यासाठी किमान एक विभाग निवडा', true);
        return;
      }
      activePrintSections = selected;
      closePrintOptionsModal();
      printMode = 'report';
      buildPrintReport();
      setTimeout(() => window.print(), 80);
    }

    function printFullReport() {
      openPrintOptionsModal();
    }

    function buildPrintSectionHTML(secId, opts) {
      if (secId === 'mom') {
        const moms = state.meetingMinutes || [];
        return `
          <div class="mb-6">
            <h2 class="text-base font-bold text-navy border-b border-navy pb-1 mb-2">📜 अधिकृत सभा इतिवृत्ते व ठराव (Minutes of Meeting — ${moms.length})</h2>
            ${moms.map(m => `
              <div class="border border-gray-300 rounded p-3 mb-3 text-xs print-break-inside-avoid">
                <div class="font-bold text-navy">${esc(m.resolutionNo)} | दिनांक: ${esc(formatMomDisplayDate(m.date))} | स्थळ: ${esc(m.venue)}</div>
                <div class="text-gray-700 mt-0.5"><strong>सभेचा प्रकार:</strong> ${esc(m.meetingType)} | <strong>अध्यक्ष:</strong> ${esc(m.chairperson || '')}</div>
                <div class="mt-1"><strong>उपस्थित:</strong> ${esc(m.attendees || '')}</div>
                <div class="mt-1.5 whitespace-pre-line bg-gray-50 p-2 rounded border border-gray-200">${esc(m.details || '')}</div>
              </div>
            `).join('') || '<p class="text-xs text-gray-500">नोंद उपलब्ध नाही.</p>'}
          </div>
        `;
      }

      const { krkFilter, statusFilter, modeFilter } = opts;
      const matchStatus = (st) => {
        if (statusFilter === 'ALL') return true;
        if (statusFilter === 'Paid') return st === 'Paid';
        return st !== 'Paid';
      };
      const matchTxMode = (md) => {
        if (!modeFilter || modeFilter === 'ALL') return true;
        const m = String(md || 'Cash').trim().toLowerCase();
        if (modeFilter === 'UPI') return m === 'upi';
        if (modeFilter === 'Cash') return m === 'cash';
        return m !== 'upi' && m !== 'cash';
      };

      // 1. KARYAKARTA-WISE DETAILED COLLECTION & FINANCIAL REPORT
      if (secId === 'karyakarta_collections' && !isMemberRole()) {
        const namesMap = new Map();
        const addName = (raw) => {
          const nm = String(raw || '').trim();
          if (!nm) return;
          if (!namesMap.has(nm.toLowerCase())) namesMap.set(nm.toLowerCase(), nm);
        };
        if (isKaryakartaRole()) {
          addName(userSession.name);
        } else {
          (state.karyakartas || []).forEach(k => addName(k.name));
          (state.registrations.vargani || []).forEach(v => addName(v.receiverName || 'नाव नोंदवलेले नाही'));
          (state.registrations.donations || []).forEach(d => addName(d.receiverName || 'नाव नोंदवलेले नाही'));
          (state.karyakartaDeposits || []).forEach(dep => addName(dep.karyakartaName));
        }

        let names = Array.from(namesMap.values());
        if (krkFilter && krkFilter !== 'ALL') {
          names = names.filter(n => n.toLowerCase() === krkFilter.toLowerCase());
        }

        let grandVargani = 0, grandDon = 0, grandUpi = 0, grandCash = 0, grandCollected = 0, grandDeposited = 0, grandDue = 0;
        const krkReports = names.map(kName => {
          const target = kName.toLowerCase();
          const kMeta = (state.karyakartas || []).find(k => String(k.name || '').trim().toLowerCase() === target);
          let varganiPaid = 0, donPaid = 0, upiPaid = 0, cashPaid = 0, pendingAmt = 0;
          const txList = [];

          (state.registrations.vargani || []).forEach(v => {
            const rec = String(v.receiverName || 'नाव नोंदवलेले नाही').trim().toLowerCase();
            if (rec === target && matchStatus(v.status) && matchTxMode(v.mode)) {
              const parts = getVarganiParts(v);
              const modeStr = String(v.mode || 'Cash').trim();
              const isUpi = modeStr.toLowerCase() === 'upi';
              if (v.status === 'Paid') {
                varganiPaid += parts.totalAmt;
                if (isUpi) upiPaid += parts.totalAmt;
                else cashPaid += parts.totalAmt;
              } else {
                pendingAmt += parts.totalAmt;
              }
              txList.push({
                receiptNo: v.receiptNo || '-',
                date: v.date || '-',
                type: 'वर्गणी',
                name: v.name || '-',
                mobile: v.mobile || '-',
                details: `${v.familyCount || 1} व्यक्ती, ${parts.totalPasses} पास (वर्गणी ${formatINR(parts.varganiAmt)}${parts.haldiAmt > 0 ? ' + पास ' + formatINR(parts.haldiAmt) : ''})`,
                mode: modeStr,
                status: v.status === 'Paid' ? 'जमा (Paid)' : 'बाकी (Pending)',
                amount: parts.totalAmt
              });
            }
          });

          (state.registrations.donations || []).forEach(d => {
            const rec = String(d.receiverName || 'नाव नोंदवलेले नाही').trim().toLowerCase();
            if (rec === target && matchStatus(d.status) && matchTxMode(d.mode)) {
              const amt = Number(d.amount) || 0;
              const modeStr = String(d.mode || 'Cash').trim();
              const isUpi = modeStr.toLowerCase() === 'upi';
              if (d.status === 'Paid') {
                donPaid += amt;
                if (isUpi) upiPaid += amt;
                else cashPaid += amt;
              } else {
                pendingAmt += amt;
              }
              txList.push({
                receiptNo: d.receiptNo || '-',
                date: d.date || '-',
                type: 'देणगी',
                name: d.name || '-',
                mobile: d.mobile || '-',
                details: `${d.purpose || 'देणगी'}${d.notes ? ' — ' + d.notes : ''}`,
                mode: modeStr,
                status: d.status === 'Paid' ? 'जमा (Paid)' : 'बाकी (Pending)',
                amount: amt
              });
            }
          });

          const collected = varganiPaid + donPaid;
          const depInfo = getKaryakartaDepositBreakdown(kName);
          const due = collected - depInfo.total;

          grandVargani += varganiPaid;
          grandDon += donPaid;
          grandUpi += upiPaid;
          grandCash += cashPaid;
          grandCollected += collected;
          grandDeposited += depInfo.total;
          grandDue += due;

          return { kName, kMeta, varganiPaid, donPaid, upiPaid, cashPaid, collected, depInfo, due, pendingAmt, txList };
        });

        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">
              कार्यकर्तानिहाय आर्थिक संकलन व जमा-बाकी अहवाल (Karyakarta-wise Financial Report)
            </h2>
            <p class="text-[11px] text-gray-600 mb-3">
              कार्यकर्ता: <strong>${krkFilter === 'ALL' ? 'सर्व कार्यकर्ता' : esc(krkFilter)}</strong> | स्थिती: <strong>${esc(statusFilter)}</strong> | माध्यम: <strong>${esc(modeFilter || 'ALL')}</strong>
            </p>

            <!-- Summary Table -->
            <table class="w-full text-[11px] border-collapse border border-gray-400 mb-5">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">#</th>
                  <th class="border border-gray-400 p-1.5 text-left">कार्यकर्त्याचे नाव</th>
                  <th class="border border-gray-400 p-1.5 text-center">पावती नोंदी</th>
                  <th class="border border-gray-400 p-1.5 text-right">वर्गणी जमा</th>
                  <th class="border border-gray-400 p-1.5 text-right">देणगी जमा</th>
                  <th class="border border-gray-400 p-1.5 text-right">UPI संकलन</th>
                  <th class="border border-gray-400 p-1.5 text-right">Cash / इतर</th>
                  <th class="border border-gray-400 p-1.5 text-right">एकूण संकलन</th>
                  <th class="border border-gray-400 p-1.5 text-right">खजिनदाराकडे जमा</th>
                  <th class="border border-gray-400 p-1.5 text-right">देणे बाकी</th>
                </tr>
              </thead>
              <tbody>
                ${krkReports.map((r, idx) => `
                  <tr>
                    <td class="border border-gray-300 p-1.5">${idx + 1}</td>
                    <td class="border border-gray-300 p-1.5 font-bold">${esc(r.kName)} ${r.kMeta && r.kMeta.mobile ? `<span class="font-normal text-gray-600">(${esc(r.kMeta.mobile)})</span>` : ''}</td>
                    <td class="border border-gray-300 p-1.5 text-center">${r.txList.length}</td>
                    <td class="border border-gray-300 p-1.5 text-right">${formatINR(r.varganiPaid)}</td>
                    <td class="border border-gray-300 p-1.5 text-right">${formatINR(r.donPaid)}</td>
                    <td class="border border-gray-300 p-1.5 text-right">${formatINR(r.upiPaid)}</td>
                    <td class="border border-gray-300 p-1.5 text-right">${formatINR(r.cashPaid)}</td>
                    <td class="border border-gray-300 p-1.5 text-right font-bold">${formatINR(r.collected)}</td>
                    <td class="border border-gray-300 p-1.5 text-right text-emerald-800">${formatINR(r.depInfo.total)}</td>
                    <td class="border border-gray-300 p-1.5 text-right font-bold ${r.due > 0 ? 'text-red-700' : 'text-emerald-800'}">${formatINR(r.due)}</td>
                  </tr>
                `).join('')}
              </tbody>
              <tfoot class="bg-gray-100 font-bold">
                <tr>
                  <td colspan="3" class="border border-gray-400 p-1.5 text-right">एकूण बेरीज (Grand Total):</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(grandVargani)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(grandDon)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(grandUpi)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(grandCash)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(grandCollected)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(grandDeposited)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(grandDue)}</td>
                </tr>
              </tfoot>
            </table>

            <!-- Receipt-by-Receipt Detailed Transaction List per Karyakarta -->
            ${krkReports.map(r => `
              <div class="mb-5 border border-gray-300 rounded p-2.5">
                <div class="flex flex-wrap justify-between items-center bg-gray-100 px-2.5 py-1.5 mb-2 border-b border-gray-300 text-xs">
                  <div>
                    <strong>कार्यकर्ता: ${esc(r.kName)}</strong>
                    ${r.kMeta && r.kMeta.area ? ` • विभाग: ${esc(r.kMeta.area)}` : ''}
                    ${r.kMeta && r.kMeta.mobile ? ` • मोबाईल: ${esc(r.kMeta.mobile)}` : ''}
                  </div>
                  <div>
                    UPI: <strong>${formatINR(r.upiPaid)}</strong> | Cash/इतर: <strong>${formatINR(r.cashPaid)}</strong> | एकूण: <strong>${formatINR(r.collected)}</strong> | जमा: <strong>${formatINR(r.depInfo.total)}</strong> | बाकी: <strong>${formatINR(r.due)}</strong>
                  </div>
                </div>

                ${r.txList.length === 0
                  ? `<p class="text-xs text-gray-500 p-2">या फिल्टरनुसार कोणतीही पावती नोंद उपलब्ध नाही.</p>`
                  : `<table class="w-full text-[11px] border-collapse border border-gray-300">
                      <thead class="bg-gray-50">
                        <tr>
                          <th class="border border-gray-300 p-1 text-left">#</th>
                          <th class="border border-gray-300 p-1 text-left">पावती क्र.</th>
                          <th class="border border-gray-300 p-1 text-left">दिनांक</th>
                          <th class="border border-gray-300 p-1 text-left">प्रकार</th>
                          <th class="border border-gray-300 p-1 text-left">सदस्य / देणगीदाराचे नाव</th>
                          <th class="border border-gray-300 p-1 text-left">मोबाईल</th>
                          <th class="border border-gray-300 p-1 text-left">तपशील</th>
                          <th class="border border-gray-300 p-1 text-center">माध्यम (Mode)</th>
                          <th class="border border-gray-300 p-1 text-center">स्थिती</th>
                          <th class="border border-gray-300 p-1 text-right">रक्कम (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${r.txList.map((t, i) => `
                          <tr>
                            <td class="border border-gray-300 p-1">${i + 1}</td>
                            <td class="border border-gray-300 p-1 font-mono font-semibold">${esc(t.receiptNo)}</td>
                            <td class="border border-gray-300 p-1">${esc(t.date)}</td>
                            <td class="border border-gray-300 p-1">${esc(t.type)}</td>
                            <td class="border border-gray-300 p-1 font-semibold">${esc(t.name)}</td>
                            <td class="border border-gray-300 p-1">${esc(t.mobile)}</td>
                            <td class="border border-gray-300 p-1">${esc(t.details)}</td>
                            <td class="border border-gray-300 p-1 text-center font-semibold">${esc(t.mode)}</td>
                            <td class="border border-gray-300 p-1 text-center">${esc(t.status)}</td>
                            <td class="border border-gray-300 p-1 text-right font-bold">${formatINR(t.amount)}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>`
                }

                ${r.depInfo.list.length > 0 ? `
                  <div class="mt-2 pt-2 border-t border-dashed border-gray-300">
                    <div class="text-[11px] font-bold text-gray-700 mb-1">खजिनदाराकडे जमा केलेला तपशील (Deposited to Khajanchi):</div>
                    <table class="w-full text-[11px] border-collapse border border-gray-300">
                      <thead class="bg-gray-50">
                        <tr>
                          <th class="border border-gray-300 p-1 text-left">दिनांक</th>
                          <th class="border border-gray-300 p-1 text-left">माध्यम</th>
                          <th class="border border-gray-300 p-1 text-left">शेरा / तपशील</th>
                          <th class="border border-gray-300 p-1 text-right">जमा रक्कम (₹)</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${r.depInfo.list.map(dep => `
                          <tr>
                            <td class="border border-gray-300 p-1">${esc(dep.date || '-')}</td>
                            <td class="border border-gray-300 p-1">${esc(dep.mode || 'Cash')}</td>
                            <td class="border border-gray-300 p-1">${esc(dep.remark || '-')}</td>
                            <td class="border border-gray-300 p-1 text-right font-semibold">${formatINR(dep.amount)}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                ` : ''}
              </div>
            `).join('')}
          </div>
        `;
      }

      // 2. DETAILED VARGANI REGISTER
      if (secId === 'vargani' && !isMemberRole()) {
        let rows = getVisibleVargani().filter(v => matchStatus(v.status) && matchTxMode(v.mode));
        if (krkFilter && krkFilter !== 'ALL') {
          rows = rows.filter(v => String(v.receiverName || '').trim().toLowerCase() === krkFilter.toLowerCase());
        }
        let totVargani = 0, totHaldi = 0, totAll = 0, totHead = 0, totPasses = 0, paidSum = 0, pendSum = 0;
        rows.forEach(v => {
          const p = getVarganiParts(v);
          totVargani += p.varganiAmt;
          totHaldi += p.haldiAmt;
          totAll += p.totalAmt;
          totHead += Number(v.familyCount) || 0;
          totPasses += p.totalPasses;
          if (v.status === 'Paid') paidSum += p.totalAmt;
          else pendSum += p.totalAmt;
        });

        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">संपूर्ण वर्गणी नोंदणी यादी (Vargani Register — ${rows.length} नोंदी)</h2>
            <p class="text-[11px] mb-2">
              जमा वर्गणी (Paid): <strong>${formatINR(paidSum)}</strong> | बाकी (Pending): <strong>${formatINR(pendSum)}</strong> | एकूण व्यक्ती: <strong>${totHead}</strong> | एकूण पास: <strong>${totPasses}</strong>
            </p>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1 text-left">#</th>
                  <th class="border border-gray-400 p-1 text-left">पावती क्र.</th>
                  <th class="border border-gray-400 p-1 text-left">दिनांक</th>
                  <th class="border border-gray-400 p-1 text-left">सदस्याचे नाव</th>
                  <th class="border border-gray-400 p-1 text-left">मोबाईल</th>
                  <th class="border border-gray-400 p-1 text-center">व्यक्ती</th>
                  <th class="border border-gray-400 p-1 text-center">पास</th>
                  <th class="border border-gray-400 p-1 text-right">वर्गणी (₹)</th>
                  <th class="border border-gray-400 p-1 text-right">पास (₹)</th>
                  <th class="border border-gray-400 p-1 text-right">एकूण (₹)</th>
                  <th class="border border-gray-400 p-1 text-center">माध्यम</th>
                  <th class="border border-gray-400 p-1 text-center">स्थिती</th>
                  <th class="border border-gray-400 p-1 text-left">स्वीकारणारे</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((v, i) => {
                  const p = getVarganiParts(v);
                  return `
                    <tr>
                      <td class="border border-gray-300 p-1">${i + 1}</td>
                      <td class="border border-gray-300 p-1 font-mono font-semibold">${esc(v.receiptNo || '-')}</td>
                      <td class="border border-gray-300 p-1">${esc(v.date || '-')}</td>
                      <td class="border border-gray-300 p-1 font-semibold">${esc(v.name)}</td>
                      <td class="border border-gray-300 p-1">${esc(v.mobile || '-')}</td>
                      <td class="border border-gray-300 p-1 text-center">${v.familyCount || 1}</td>
                      <td class="border border-gray-300 p-1 text-center">${p.totalPasses}</td>
                      <td class="border border-gray-300 p-1 text-right">${formatINR(p.varganiAmt)}</td>
                      <td class="border border-gray-300 p-1 text-right">${formatINR(p.haldiAmt)}</td>
                      <td class="border border-gray-300 p-1 text-right font-bold">${formatINR(p.totalAmt)}</td>
                      <td class="border border-gray-300 p-1 text-center">${esc(v.mode || 'Cash')}</td>
                      <td class="border border-gray-300 p-1 text-center">${v.status === 'Paid' ? 'भरले' : 'बाकी'}</td>
                      <td class="border border-gray-300 p-1">${esc(v.receiverName || '-')}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
              <tfoot class="bg-gray-100 font-bold">
                <tr>
                  <td colspan="5" class="border border-gray-400 p-1 text-right">एकूण बेरीज:</td>
                  <td class="border border-gray-400 p-1 text-center">${totHead}</td>
                  <td class="border border-gray-400 p-1 text-center">${totPasses}</td>
                  <td class="border border-gray-400 p-1 text-right">${formatINR(totVargani)}</td>
                  <td class="border border-gray-400 p-1 text-right">${formatINR(totHaldi)}</td>
                  <td class="border border-gray-400 p-1 text-right">${formatINR(totAll)}</td>
                  <td colspan="3" class="border border-gray-400 p-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }

      // 3. DETAILED DONATIONS REGISTER
      if (secId === 'donations' && !isMemberRole()) {
        let rows = getVisibleDonations().filter(d => matchStatus(d.status) && matchTxMode(d.mode));
        if (krkFilter && krkFilter !== 'ALL') {
          rows = rows.filter(d => String(d.receiverName || '').trim().toLowerCase() === krkFilter.toLowerCase());
        }
        const paidSum = rows.filter(d => d.status === 'Paid').reduce((s, d) => s + (Number(d.amount) || 0), 0);
        const pendSum = rows.filter(d => d.status !== 'Paid').reduce((s, d) => s + (Number(d.amount) || 0), 0);

        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">संपूर्ण देणगी नोंदणी यादी (Donations Register — ${rows.length} नोंदी)</h2>
            <p class="text-[11px] mb-2">जमा देणगी (Paid): <strong>${formatINR(paidSum)}</strong> | बाकी (Pending): <strong>${formatINR(pendSum)}</strong></p>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1 text-left">#</th>
                  <th class="border border-gray-400 p-1 text-left">पावती क्र.</th>
                  <th class="border border-gray-400 p-1 text-left">दिनांक</th>
                  <th class="border border-gray-400 p-1 text-left">देणगीदाराचे नाव</th>
                  <th class="border border-gray-400 p-1 text-left">मोबाईल</th>
                  <th class="border border-gray-400 p-1 text-left">देणगीचा हेतू</th>
                  <th class="border border-gray-400 p-1 text-left">तपशील / शेरा</th>
                  <th class="border border-gray-400 p-1 text-right">रक्कम (₹)</th>
                  <th class="border border-gray-400 p-1 text-center">माध्यम</th>
                  <th class="border border-gray-400 p-1 text-center">स्थिती</th>
                  <th class="border border-gray-400 p-1 text-left">स्वीकारणारे</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((d, i) => `
                  <tr>
                    <td class="border border-gray-300 p-1">${i + 1}</td>
                    <td class="border border-gray-300 p-1 font-mono font-semibold">${esc(d.receiptNo || '-')}</td>
                    <td class="border border-gray-300 p-1">${esc(d.date || '-')}</td>
                    <td class="border border-gray-300 p-1 font-semibold">${esc(d.name)}</td>
                    <td class="border border-gray-300 p-1">${esc(d.mobile || '-')}</td>
                    <td class="border border-gray-300 p-1">${esc(d.purpose || '-')}</td>
                    <td class="border border-gray-300 p-1">${esc(d.notes || '-')}</td>
                    <td class="border border-gray-300 p-1 text-right font-bold">${formatINR(d.amount)}</td>
                    <td class="border border-gray-300 p-1 text-center">${esc(d.mode || 'Cash')}</td>
                    <td class="border border-gray-300 p-1 text-center">${d.status === 'Paid' ? 'जमा' : 'बाकी'}</td>
                    <td class="border border-gray-300 p-1">${esc(d.receiverName || '-')}</td>
                  </tr>
                `).join('')}
              </tbody>
              <tfoot class="bg-gray-100 font-bold">
                <tr>
                  <td colspan="7" class="border border-gray-400 p-1 text-right">एकूण जमा देणगी (Paid Total):</td>
                  <td class="border border-gray-400 p-1 text-right">${formatINR(paidSum)}</td>
                  <td colspan="3" class="border border-gray-400 p-1"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }

      // 2B. INCOME SOURCE & UPI/CASH RECONCILIATION STATEMENT
      if (secId === 'income_summary' && isKhajindarOrAdmin()) {
        const m = computeMetrics();
        const mb = computeKhajanchiModeBreakdown();
        const donList = state.registrations.donations || [];
        const byPurpose = (kw) => donList.filter(d => d.status === 'Paid' && String(d.purpose || '').includes(kw)).reduce((s, d) => s + (Number(d.amount) || 0), 0);
        const schoolDon = byPurpose('School Students');
        const giftsDon = byPurpose('Participants Gifts');
        const laniDon = byPurpose('Haldi Kunku');
        const generalDon = Math.max(0, m.donationsPaid - (schoolDon + giftsDon + laniDon));

        return `
          <div class="mb-6 print-break-inside-avoid">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">उत्पन्न स्रोतनिहाय व UPI / Cash ताळमेळ अहवाल (Income & Mode Statement)</h2>
            <p class="text-xs mb-2">
              UPI संकलन: <strong>${formatINR(mb.totalUpi)}</strong> | रोख (Cash) संकलन: <strong>${formatINR(mb.totalCash)}</strong> | बँक/चेक: <strong>${formatINR(mb.totalOther)}</strong> | खजिनदाराकडे जमा: <strong>${formatINR(mb.depTotal)}</strong> | कार्यकर्त्यांकडे बाकी: <strong>${formatINR(mb.pendingWithKaryakartas)}</strong>
            </p>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">#</th>
                  <th class="border border-gray-400 p-1.5 text-left">उत्पन्नाचा स्रोत</th>
                  <th class="border border-gray-400 p-1.5 text-left">तपशील</th>
                  <th class="border border-gray-400 p-1.5 text-right">बाकी (Pending ₹)</th>
                  <th class="border border-gray-400 p-1.5 text-right">प्रत्यक्ष जमा (Received ₹)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="border border-gray-300 p-1.5">1</td>
                  <td class="border border-gray-300 p-1.5 font-semibold">मागील वर्षीची शिल्लक (Opening Balance)</td>
                  <td class="border border-gray-300 p-1.5">मागील संमेलनाची शिल्लक</td>
                  <td class="border border-gray-300 p-1.5 text-right">—</td>
                  <td class="border border-gray-300 p-1.5 text-right font-bold">${formatINR(m.previousYearBalance)}</td>
                </tr>
                <tr>
                  <td class="border border-gray-300 p-1.5">2</td>
                  <td class="border border-gray-300 p-1.5 font-semibold">संमेलन वर्गणी व अतिरिक्त पास (Vargani)</td>
                  <td class="border border-gray-300 p-1.5">व्यक्ती: ${m.totalHeadcount}</td>
                  <td class="border border-gray-300 p-1.5 text-right">${formatINR(m.varganiPending)}</td>
                  <td class="border border-gray-300 p-1.5 text-right font-bold">${formatINR(m.varganiPaid)}</td>
                </tr>
                <tr>
                  <td class="border border-gray-300 p-1.5">3</td>
                  <td class="border border-gray-300 p-1.5 font-semibold">देणगी — शालेय विद्यार्थी मदत</td>
                  <td class="border border-gray-300 p-1.5">विद्यार्थी गुणगौरव निधी</td>
                  <td class="border border-gray-300 p-1.5 text-right">—</td>
                  <td class="border border-gray-300 p-1.5 text-right">${formatINR(schoolDon)}</td>
                </tr>
                <tr>
                  <td class="border border-gray-300 p-1.5">4</td>
                  <td class="border border-gray-300 p-1.5 font-semibold">देणगी — सहभागी भेटवस्तू</td>
                  <td class="border border-gray-300 p-1.5">कार्यक्रम भेटवस्तू निधी</td>
                  <td class="border border-gray-300 p-1.5 text-right">—</td>
                  <td class="border border-gray-300 p-1.5 text-right">${formatINR(giftsDon)}</td>
                </tr>
                <tr>
                  <td class="border border-gray-300 p-1.5">5</td>
                  <td class="border border-gray-300 p-1.5 font-semibold">देणगी — हळदीकुंकू व लाणी</td>
                  <td class="border border-gray-300 p-1.5">महिला व लाणी कार्यक्रम निधी</td>
                  <td class="border border-gray-300 p-1.5 text-right">—</td>
                  <td class="border border-gray-300 p-1.5 text-right">${formatINR(laniDon)}</td>
                </tr>
                <tr>
                  <td class="border border-gray-300 p-1.5">6</td>
                  <td class="border border-gray-300 p-1.5 font-semibold">देणगी — इतर / सामान्य देणग्या</td>
                  <td class="border border-gray-300 p-1.5">सदस्य व हितचिंतक देणगी</td>
                  <td class="border border-gray-300 p-1.5 text-right">${formatINR(m.donationsPending)}</td>
                  <td class="border border-gray-300 p-1.5 text-right">${formatINR(generalDon)}</td>
                </tr>
                <tr>
                  <td class="border border-gray-300 p-1.5">7</td>
                  <td class="border border-gray-300 p-1.5 font-semibold">इतर प्रायोजकत्व / जमा</td>
                  <td class="border border-gray-300 p-1.5">विशेष प्रायोजकत्व</td>
                  <td class="border border-gray-300 p-1.5 text-right">—</td>
                  <td class="border border-gray-300 p-1.5 text-right">${formatINR(m.otherDonations)}</td>
                </tr>
              </tbody>
              <tfoot class="bg-gray-100 font-bold">
                <tr>
                  <td colspan="3" class="border border-gray-400 p-1.5 text-right">एकूण उपलब्ध निधी (Total Available Income):</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(m.varganiPending + m.donationsPending)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(m.totalIncome)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }

      // 4. BUDGET & EXPENSES
      if (secId === 'budget' && isKhajindarOrAdmin()) {
        const m = computeMetrics();
        return `
          <div class="mb-6 print-break-inside-avoid">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">अंदाजपत्रक व जमा-खर्च हिशेब (Budget & Expenses)</h2>
            <p class="text-xs mb-2">
              मागील वर्षीची शिल्लक: <strong>${formatINR(m.previousYearBalance)}</strong> | वर्गणी जमा: <strong>${formatINR(m.varganiPaid)}</strong> | देणगी जमा: <strong>${formatINR(m.donationsPaid)}</strong> | इतर जमा: <strong>${formatINR(m.otherDonations)}</strong> | एकूण निधी: <strong>${formatINR(m.totalIncome)}</strong> | प्रत्यक्ष खर्च: <strong>${formatINR(m.totalActual)}</strong> | निव्वळ शिल्लक: <strong>${formatINR(m.netBalance)}</strong>
            </p>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">#</th>
                  <th class="border border-gray-400 p-1.5 text-left">खर्चाचा विषय</th>
                  <th class="border border-gray-400 p-1.5 text-left">विक्रेता / तपशील</th>
                  <th class="border border-gray-400 p-1.5 text-right">अंदाजित (₹)</th>
                  <th class="border border-gray-400 p-1.5 text-right">प्रत्यक्ष (₹)</th>
                  <th class="border border-gray-400 p-1.5 text-right">आगाऊ (₹)</th>
                  <th class="border border-gray-400 p-1.5 text-right">बाकी देणे (₹)</th>
                  <th class="border border-gray-400 p-1.5 text-left">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                ${state.budget.expenses.map((ex, i) => {
                  const due = (Number(ex.actual) || 0) - (Number(ex.advance) || 0);
                  return `
                    <tr>
                      <td class="border border-gray-300 p-1.5">${i + 1}</td>
                      <td class="border border-gray-300 p-1.5 font-medium">${esc(ex.category)}</td>
                      <td class="border border-gray-300 p-1.5">${esc(ex.vendor || '-')}</td>
                      <td class="border border-gray-300 p-1.5 text-right">${formatINR(ex.estimated)}</td>
                      <td class="border border-gray-300 p-1.5 text-right">${formatINR(ex.actual)}</td>
                      <td class="border border-gray-300 p-1.5 text-right">${formatINR(ex.advance)}</td>
                      <td class="border border-gray-300 p-1.5 text-right font-semibold">${formatINR(due)}</td>
                      <td class="border border-gray-300 p-1.5">${esc(ex.status)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
              <tfoot class="bg-gray-100 font-bold">
                <tr>
                  <td colspan="3" class="border border-gray-400 p-1.5 text-right">एकूण खर्च बेरीज:</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(m.totalEstimated)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(m.totalActual)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(m.totalAdvance)}</td>
                  <td class="border border-gray-400 p-1.5 text-right">${formatINR(m.totalActual - m.totalAdvance)}</td>
                  <td class="border border-gray-400 p-1.5"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }

      // 5. LANI QR PASSES
      if (secId === 'laniPasses' && !isMemberRole()) {
        const paidRecords = getVisibleVargani().filter(v => v.status === 'Paid');
        const ls = getLaniStats();
        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">हळदीकुंकू व लाणी पास वितरण यादी (Haldi Kunku & Lani Passes)</h2>
            <p class="text-[11px] mb-2">एकूण पास: <strong>${ls.totalPasses}</strong> | लाणी मिळाली (Claimed): <strong>${ls.claimed}</strong> | बाकी (Pending): <strong>${ls.remaining}</strong></p>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1 text-left">#</th>
                  <th class="border border-gray-400 p-1 text-left">पावती क्र.</th>
                  <th class="border border-gray-400 p-1 text-left">सदस्याचे नाव</th>
                  <th class="border border-gray-400 p-1 text-left">मोबाईल</th>
                  <th class="border border-gray-400 p-1 text-center">एकूण पास</th>
                  <th class="border border-gray-400 p-1 text-left">पास कोड व लाणी स्थिती</th>
                </tr>
              </thead>
              <tbody>
                ${paidRecords.map((r, i) => {
                  const parts = getVarganiParts(r);
                  const codesList = [];
                  for (let idx = 1; idx <= parts.totalPasses; idx++) {
                    const c = getPassCode(r, idx);
                    const cl = getPassClaimInfo(r, idx);
                    codesList.push(`${c}: ${cl ? '✔ मिळाले (' + cl.claimedAt + ')' : 'बाकी'}`);
                  }
                  return `
                    <tr>
                      <td class="border border-gray-300 p-1">${i + 1}</td>
                      <td class="border border-gray-300 p-1 font-mono">${esc(r.receiptNo || '-')}</td>
                      <td class="border border-gray-300 p-1 font-semibold">${esc(r.name)}</td>
                      <td class="border border-gray-300 p-1">${esc(r.mobile || '-')}</td>
                      <td class="border border-gray-300 p-1 text-center">${parts.totalPasses}</td>
                      <td class="border border-gray-300 p-1">${esc(codesList.join(' | '))}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      // 6. STUDENTS
      if (secId === 'students') {
        const rows = state.registrations.students || [];
        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">विद्यार्थी गुणगौरव यादी (${rows.length} विद्यार्थी)</h2>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">#</th>
                  <th class="border border-gray-400 p-1.5 text-left">विद्यार्थ्याचे नाव</th>
                  <th class="border border-gray-400 p-1.5 text-left">पालकांचे नाव</th>
                  <th class="border border-gray-400 p-1.5 text-left">परीक्षा</th>
                  <th class="border border-gray-400 p-1.5 text-left">निकाल / टक्केवारी</th>
                  <th class="border border-gray-400 p-1.5 text-center">गुणपत्रिका</th>
                  <th class="border border-gray-400 p-1.5 text-center">भेटवस्तू</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r, i) => `
                  <tr>
                    <td class="border border-gray-300 p-1.5">${i + 1}</td>
                    <td class="border border-gray-300 p-1.5 font-semibold">${esc(r.name)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.parent || '-')}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.exam)}</td>
                    <td class="border border-gray-300 p-1.5 font-semibold">${esc(r.result || '-')}</td>
                    <td class="border border-gray-300 p-1.5 text-center">${esc(r.marksheet)}</td>
                    <td class="border border-gray-300 p-1.5 text-center">${esc(r.gift)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      // 7. CULTURAL
      if (secId === 'cultural') {
        const rows = state.registrations.cultural || [];
        const totalMins = rows.reduce((s, r) => s + (Number(r.duration) || 0), 0);
        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">सांस्कृतिक कार्यक्रम यादी (${rows.length} सादरीकरणे • एकूण ${totalMins} मिनिटे)</h2>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">क्रम</th>
                  <th class="border border-gray-400 p-1.5 text-left">कलाकार / ग्रुप</th>
                  <th class="border border-gray-400 p-1.5 text-left">प्रकार</th>
                  <th class="border border-gray-400 p-1.5 text-left">गाण्याचे नाव</th>
                  <th class="border border-gray-400 p-1.5 text-center">कालावधी</th>
                  <th class="border border-gray-400 p-1.5 text-center">ट्रॅक तयार</th>
                  <th class="border border-gray-400 p-1.5 text-left">संपर्क</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r, i) => `
                  <tr>
                    <td class="border border-gray-300 p-1.5">${i + 1}</td>
                    <td class="border border-gray-300 p-1.5 font-semibold">${esc(r.name)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.type)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.songName || '-')}</td>
                    <td class="border border-gray-300 p-1.5 text-center">${r.duration || 0} मिनिटे</td>
                    <td class="border border-gray-300 p-1.5 text-center">${esc(r.ready)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.contact || '-')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      // 8. SWEET DONORS
      if (secId === 'sweetDonors') {
        const rows = state.registrations.sweetDonors || [];
        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">स्वीट बॅनर देणगीदार यादी (${rows.length} देणगीदार)</h2>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">#</th>
                  <th class="border border-gray-400 p-1.5 text-left">देणगीदाराचे नाव (बॅनरसाठी)</th>
                  <th class="border border-gray-400 p-1.5 text-left">रक्कम / मिठाई तपशील</th>
                  <th class="border border-gray-400 p-1.5 text-center">नाव तपासले का?</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r, i) => `
                  <tr>
                    <td class="border border-gray-300 p-1.5">${i + 1}</td>
                    <td class="border border-gray-300 p-1.5 font-semibold">${esc(r.name)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.item || '-')}</td>
                    <td class="border border-gray-300 p-1.5 text-center">${esc(r.checked)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      // 9. SENIOR CITIZENS
      if (secId === 'seniorCitizens') {
        const rows = state.registrations.seniorCitizens || [];
        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">वरिष्ठ नागरिक सत्कार यादी (${rows.length} नोंदी)</h2>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">#</th>
                  <th class="border border-gray-400 p-1.5 text-left">वरिष्ठ नागरिकाचे नाव</th>
                  <th class="border border-gray-400 p-1.5 text-center">वय</th>
                  <th class="border border-gray-400 p-1.5 text-left">मूळ गाव / तालुका</th>
                  <th class="border border-gray-400 p-1.5 text-left">मोबाईल</th>
                  <th class="border border-gray-400 p-1.5 text-left">विशेष परिचय</th>
                  <th class="border border-gray-400 p-1.5 text-center">सत्कार स्थिती</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r, i) => `
                  <tr>
                    <td class="border border-gray-300 p-1.5">${i + 1}</td>
                    <td class="border border-gray-300 p-1.5 font-semibold">${esc(r.name)}</td>
                    <td class="border border-gray-300 p-1.5 text-center">${r.age ? esc(r.age) + ' वर्षे' : '-'}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.gav || '-')}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.mobile || '-')}</td>
                    <td class="border border-gray-300 p-1.5">${esc(r.notes || '-')}</td>
                    <td class="border border-gray-300 p-1.5 text-center">${r.honoured === 'होय' ? '✔ पूर्ण' : 'बाकी'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      // 10. MEMBER DIRECTORY
      if (secId === 'memberDirectory') {
        const all = Array.isArray(state.memberProfiles) ? state.memberProfiles : [];
        const q = String(memberDirectoryQuery || '').trim().toLowerCase();
        const filtered = all.filter(p => {
          const fam = Array.isArray(p.familyMembers) ? p.familyMembers : [];
          const searchable = [
            p.fullName, p.mobile, p.taluka, p.gav, p.area, p.address, p.education, p.occupation, p.gender, p.maritalStatus,
            ...fam.flatMap(f => [f.name, f.mobile, f.relation, f.gender, f.maritalStatus, f.education, f.occupation, f.area, f.taluka, f.gav, f.address])
          ].join(' ').toLowerCase();
          const areaMatch = memberDirectoryArea === 'ALL'
            || String(p.area || '').trim() === memberDirectoryArea
            || fam.some(f => String(f.area || '').trim() === memberDirectoryArea);
          return (!q || searchable.includes(q)) && areaMatch;
        }).sort((a, b) => String(a.fullName || '').localeCompare(String(b.fullName || ''), 'mr'));

        const totalPersons = filtered.reduce((sum, p) => {
          const famLen = Array.isArray(p.familyMembers) ? p.familyMembers.length : 0;
          return sum + 1 + famLen;
        }, 0);

        const filterBadges = [];
        if (memberDirectoryArea && memberDirectoryArea !== 'ALL') filterBadges.push(`विभाग: ${esc(memberDirectoryArea)}`);
        if (q) filterBadges.push(`शोध: "${esc(memberDirectoryQuery)}"`);
        const filterSuffix = filterBadges.length ? ` | फिल्टर: ${filterBadges.join(', ')}` : '';

        const rowsHtml = filtered.map((p, famIdx) => {
          const fam = Array.isArray(p.familyMembers) ? p.familyMembers : [];
          const people = [
            {
              name: p.fullName || '-',
              relation: 'स्वतः (Self)',
              gender: p.gender || '-',
              maritalStatus: p.maritalStatus || '-',
              age: p.age || '-',
              education: p.education || '-',
              mobile: p.mobile || '-',
              area: p.area || '-',
              address: p.address || '-',
              taluka: p.taluka || '-',
              gav: p.gav || '-',
              occupation: p.occupation || '-',
              isPrimary: true
            },
            ...fam.map(f => {
              const loc = resolveFamilyMemberLocation(f, p);
              return {
                name: f.name || '-',
                relation: f.relation || '-',
                gender: f.gender || '-',
                maritalStatus: f.maritalStatus || '-',
                age: f.age || '-',
                education: f.education || '-',
                mobile: f.mobile || '-',
                area: loc.area || '-',
                address: loc.address || '-',
                taluka: loc.taluka || '-',
                gav: loc.gav || '-',
                occupation: f.occupation || '-',
                isPrimary: false
              };
            })
          ];

          const areaSpans = computeConsecutiveSpans(people, 'area');
          const addressSpans = computeConsecutiveSpans(people, 'address');
          const talukaSpans = computeConsecutiveSpans(people, 'taluka');
          const gavSpans = computeConsecutiveSpans(people, 'gav');
          const rowBg = famIdx % 2 === 1 ? 'bg-gray-50' : 'bg-white';

          return people.map((person, pIdx) => {
            const isLastInFamily = pIdx === people.length - 1;
            const bottomBorder = isLastInFamily ? 'border-b-2 border-b-gray-500' : '';
            const mergedBottom = (span) => (pIdx + span === people.length) ? 'border-b-2 border-b-gray-500' : '';

            const areaCell = areaSpans[pIdx] > 0
              ? `<td rowspan="${areaSpans[pIdx]}" class="border border-gray-300 px-1.5 py-1 font-semibold text-navy align-middle ${mergedBottom(areaSpans[pIdx])}">${esc(person.area)}</td>`
              : '';
            const addressCell = addressSpans[pIdx] > 0
              ? `<td rowspan="${addressSpans[pIdx]}" class="border border-gray-300 px-1.5 py-1 text-gray-800 align-middle ${mergedBottom(addressSpans[pIdx])}">${esc(person.address)}</td>`
              : '';
            const talukaCell = talukaSpans[pIdx] > 0
              ? `<td rowspan="${talukaSpans[pIdx]}" class="border border-gray-300 px-1.5 py-1 text-gray-800 align-middle ${mergedBottom(talukaSpans[pIdx])}">${esc(person.taluka)}</td>`
              : '';
            const gavCell = gavSpans[pIdx] > 0
              ? `<td rowspan="${gavSpans[pIdx]}" class="border border-gray-300 px-1.5 py-1 text-gray-800 align-middle ${mergedBottom(gavSpans[pIdx])}">${esc(person.gav)}</td>`
              : '';

            return `<tr class="${rowBg} ${bottomBorder} align-middle">
              ${pIdx === 0 ? `<td rowspan="${people.length}" class="border border-gray-300 border-b-2 border-b-gray-500 px-1.5 py-1 text-center font-bold text-navy align-middle bg-gray-100">${famIdx + 1}</td>` : ''}
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 ${person.isPrimary ? 'font-bold text-navy' : 'font-medium text-gray-900'}">${esc(person.name)}</td>
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 text-gray-800">${esc(person.relation)}</td>
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 text-gray-800">${esc(person.gender)}</td>
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 text-gray-800">${esc(person.maritalStatus)}</td>
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 text-center text-gray-800">${esc(person.age)}</td>
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 text-gray-800">${esc(person.education)}</td>
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 whitespace-nowrap font-medium text-gray-900">${esc(person.mobile)}</td>
              ${areaCell}
              ${addressCell}
              ${talukaCell}
              ${gavCell}
              <td class="border border-gray-300 ${bottomBorder} px-1.5 py-1 text-gray-800">${esc(person.occupation)}</td>
            </tr>`;
          }).join('');
        }).join('');

        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">नोंदणीकृत सदस्य व कुटुंब निर्देशिका (${filtered.length} कुटुंबे • एकूण ${totalPersons} व्यक्ती${filterSuffix})</h2>
            ${filtered.length ? `
              <table class="w-full text-[9.5px] leading-tight border-collapse border border-gray-400">
                <thead class="bg-gray-100 font-bold text-gray-800">
                  <tr>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-center">Sr. No.</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Name</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Relation</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Gender</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Marital Status</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-center">Age</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Education</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Contact No.</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Area</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Address</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Taluka</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Gav</th>
                    <th class="border border-gray-400 px-1.5 py-1.5 text-left">Occupation</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            ` : '<p class="text-xs text-gray-500">नोंदणीकृत सदस्य उपलब्ध नाहीत.</p>'}
          </div>
        `;
      }

      // 11. COMMITTEES & LEADERSHIP
      if (secId === 'committees') {
        const org = getOrgLeadership();
        const leaders = [
          { role: 'अध्यक्ष (President)', name: org.presidentName, mobile: org.presidentMobile },
          { role: 'उपाध्यक्ष (Vice President)', name: org.vicePresidentName, mobile: org.vicePresidentMobile },
          { role: 'सेक्रेटरी (Secretary)', name: org.secretaryName, mobile: org.secretaryMobile },
          { role: 'सह सेक्रेटरी (Joint Secretary)', name: org.jointSecretaryName, mobile: org.jointSecretaryMobile },
          { role: 'खजानची (Treasurer)', name: org.treasurerName, mobile: org.treasurerMobile },
          { role: 'सह खजानची (Joint Treasurer)', name: org.jointTreasurerName, mobile: org.jointTreasurerMobile }
        ];
        const kList = Array.isArray(state.karyakartas) ? state.karyakartas : [];
        return `
          <div class="mb-6 print-break-inside-avoid">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">ट्रस्ट पदाधिकारी व कमिटी रचना (Leadership & Committees)</h2>
            <table class="w-full text-[11px] border-collapse border border-gray-400 mb-3">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">पद</th>
                  <th class="border border-gray-400 p-1.5 text-left">पदाधिकाऱ्याचे नाव</th>
                  <th class="border border-gray-400 p-1.5 text-left">मोबाईल क्रमांक</th>
                </tr>
              </thead>
              <tbody>
                ${leaders.map(l => `
                  <tr>
                    <td class="border border-gray-300 p-1.5 font-semibold">${esc(l.role)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(l.name || '-')}</td>
                    <td class="border border-gray-300 p-1.5">${esc(l.mobile || '-')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
            <table class="w-full text-[11px] border-collapse border border-gray-400 mb-3">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">कमिटी</th>
                  <th class="border border-gray-400 p-1.5 text-left">सीनियर सदस्य</th>
                  <th class="border border-gray-400 p-1.5 text-left">तरुण सदस्य</th>
                  <th class="border border-gray-400 p-1.5 text-left">स्वयंसेवक / तपशील</th>
                  <th class="border border-gray-400 p-1.5 text-center">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                ${state.committees.map(c => {
                  const ok = c.seniorName.trim() && c.youngName.trim();
                  return `
                    <tr>
                      <td class="border border-gray-300 p-1.5 font-semibold">${esc(c.name)}</td>
                      <td class="border border-gray-300 p-1.5">${esc(c.seniorName || '-')} ${c.seniorMobile ? '(' + esc(c.seniorMobile) + ')' : ''}</td>
                      <td class="border border-gray-300 p-1.5">${esc(c.youngName || '-')} ${c.youngMobile ? '(' + esc(c.youngMobile) + ')' : ''}</td>
                      <td class="border border-gray-300 p-1.5">${esc(c.volunteers || '-')}</td>
                      <td class="border border-gray-300 p-1.5 text-center">${ok ? 'पूर्ण' : 'अपूर्ण'}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
            ${kList.length > 0 ? `
              <h3 class="text-xs font-bold text-navy mb-1">मंजूर कार्यकर्ते यादी (${kList.length}):</h3>
              <table class="w-full text-[11px] border-collapse border border-gray-400">
                <thead class="bg-gray-100">
                  <tr>
                    <th class="border border-gray-400 p-1 text-left">#</th>
                    <th class="border border-gray-400 p-1 text-left">कार्यकर्त्याचे नाव</th>
                    <th class="border border-gray-400 p-1 text-left">विभाग / क्षेत्र</th>
                    <th class="border border-gray-400 p-1 text-left">मोबाईल क्रमांक</th>
                  </tr>
                </thead>
                <tbody>
                  ${kList.map((k, idx) => `
                    <tr>
                      <td class="border border-gray-300 p-1">${idx + 1}</td>
                      <td class="border border-gray-300 p-1 font-semibold">${esc(k.name)}</td>
                      <td class="border border-gray-300 p-1">${esc(k.area || '-')}</td>
                      <td class="border border-gray-300 p-1">${esc(k.mobile || '-')}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            ` : ''}
          </div>
        `;
      }

      // 12. TASKS CHECKLIST
      if (secId === 'tasks' && !isMemberRole()) {
        return `
          <div class="mb-6">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">टप्पावार चेकलिस्ट स्थिती (Phase-wise Task Monitor)</h2>
            <table class="w-full text-[11px] border-collapse border border-gray-400">
              <thead class="bg-gray-100">
                <tr>
                  <th class="border border-gray-400 p-1.5 text-left">टप्पा</th>
                  <th class="border border-gray-400 p-1.5 text-left">कामाचा तपशील</th>
                  <th class="border border-gray-400 p-1.5 text-left">जबाबदार</th>
                  <th class="border border-gray-400 p-1.5 text-left">तारीख</th>
                  <th class="border border-gray-400 p-1.5 text-left">स्थिती</th>
                  <th class="border border-gray-400 p-1.5 text-left">शेरा</th>
                </tr>
              </thead>
              <tbody>
                ${state.tasks.map(t => `
                  <tr>
                    <td class="border border-gray-300 p-1.5">${esc(t.phase)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(t.title)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(t.owner || '-')}</td>
                    <td class="border border-gray-300 p-1.5">${esc(t.deadline || '-')}</td>
                    <td class="border border-gray-300 p-1.5 font-semibold">${esc(t.status)}</td>
                    <td class="border border-gray-300 p-1.5">${esc(t.remark || '-')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;
      }

      // 14. EXECUTIVE OVERVIEW
      if (secId === 'overview' && isKhajindarOrAdmin()) {
        const m = computeMetrics();
        return `
          <div class="mb-6 print-break-inside-avoid">
            <h2 class="text-sm font-bold text-navy border-b-2 border-navy pb-1 mb-2">संक्षिप्त कार्यकारी आढावा (Executive Overview)</h2>
            <div class="grid grid-cols-4 gap-2 text-xs">
              <div class="border border-gray-300 p-2 rounded">
                <div class="text-gray-500">एकूण प्रगती</div>
                <div class="font-bold text-sm text-navy">${m.taskPct}% (${m.doneTasks}/${m.totalTasks})</div>
              </div>
              <div class="border border-gray-300 p-2 rounded">
                <div class="text-gray-500">कमिट्या सज्ज</div>
                <div class="font-bold text-sm text-navy">${m.readyCommittees} / ${m.totalCommittees}</div>
              </div>
              <div class="border border-gray-300 p-2 rounded">
                <div class="text-gray-500">जमा वर्गणी / उपस्थिती</div>
                <div class="font-bold text-sm text-navy">${formatINR(m.varganiPaid)} (${m.totalHeadcount} लोक)</div>
              </div>
              <div class="border border-gray-300 p-2 rounded">
                <div class="text-gray-500">निव्वळ शिल्लक</div>
                <div class="font-bold text-sm text-navy">${formatINR(m.netBalance)}</div>
              </div>
            </div>
          </div>
        `;
      }

      return '';
    }

    function buildPrintReport() {
      const printEl = document.getElementById('print-report-container');
      const todayStr = new Date().toLocaleDateString('mr-IN');
      const krkFilter = document.getElementById('print-filter-karyakarta')?.value || 'ALL';
      const statusFilter = document.getElementById('print-filter-status')?.value || 'ALL';
      const modeFilter = document.getElementById('print-filter-mode')?.value || 'ALL';
      const sectionsToRender = (Array.isArray(activePrintSections) && activePrintSections.length > 0)
        ? activePrintSections
        : ['karyakarta_collections'];

      let dynPageStyle = document.getElementById('dynamic-print-page-style');
      if (!dynPageStyle) {
        dynPageStyle = document.createElement('style');
        dynPageStyle.id = 'dynamic-print-page-style';
        document.head.appendChild(dynPageStyle);
      }
      dynPageStyle.textContent = sectionsToRender.includes('memberDirectory')
        ? '@media print { @page { size: A4 landscape; margin: 8mm; } }'
        : '@media print { @page { size: A4 portrait; margin: 12mm; } }';

      const bodyHtml = sectionsToRender.map(secId => buildPrintSectionHTML(secId, { krkFilter, statusFilter, modeFilter })).join('');

      printEl.innerHTML = `
        <div class="border-b-2 border-navy pb-3 mb-4 flex items-center gap-3">
          <img src="${OFFICIAL_LOGO_URL}" alt="अधिकृत लोगो" class="w-14 h-14 object-contain shrink-0" />
          <div>
            <h1 class="text-xl font-bold text-navy">${esc((state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust')} — ${esc(getActiveSammelan().title)}</h1>
            <p class="text-xs text-gray-700 mt-0.5">
              Trust Reg. No.: ${esc((state.trustDetails && state.trustDetails.regNo) || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc((state.trustDetails && state.trustDetails.societyRegNo) || 'F/23245/Ahmedabad')} (Dt. ${esc((state.trustDetails && state.trustDetails.societyRegDate) || '30/10/2026')}) | संमेलन दिनांक: ${esc(getActiveSammelan().eventDate)} | ${esc(getActiveSammelan().venue)}
            </p>
            <p class="text-[11px] text-gray-500 mt-0.5">
              अहवाल दिनांक: ${todayStr} | प्रिंट काढणारे: ${esc(userSession.name || userSession.role || 'Admin')}
            </p>
          </div>
        </div>
        ${bodyHtml || '<p class="text-xs text-gray-500">निवडलेल्या विभागासाठी डेटा उपलब्ध नाही.</p>'}
      `;
    }

    window.addEventListener('beforeprint', () => {
      if (printMode === 'report') {
        buildPrintReport();
      }
    });

    window.addEventListener('afterprint', () => {
      printMode = 'report';
      const dynPageStyle = document.getElementById('dynamic-print-page-style');
      if (dynPageStyle) dynPageStyle.textContent = '';
    });


    // =========================================================================
    // ==================== TRUST AUDIT & MULTI-SAMMELAN ENGINE (v7) ===========
    // =========================================================================
    let selectedAuditSammelanId = null;

    function toMarathiDigits(val) {
      const map = { '0':'०','1':'१','2':'२','3':'३','4':'४','5':'५','6':'६','7':'७','8':'८','9':'९' };
      return String(val ?? '').replace(/[0-9]/g, d => map[d] || d);
    }

    function createDefaultExpenseList() {
      return [
        { id: uid('E'), category: 'पालडी हॉल भाडे', vendor: 'नरोत्तम झवेरी हॉल', voucherNo: '', paymentMode: 'Bank Transfer', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'केटरिंग / भोजन', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'साउंड सिस्टम', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'पावतीबुक व दर्शिका छपाई', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'स्वीट देणगीदार बॅनर', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'फुलहार', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'पिण्याचे पाणी', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'हळदीकुंकू साहित्य', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'लाणी', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'इनाम व विद्यार्थी बक्षिसे', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' },
        { id: uid('E'), category: 'इतर खर्च', vendor: '', voucherNo: '', paymentMode: 'Cash', estimated: 0, actual: 0, advance: 0, status: 'बाकी' }
      ];
    }

    function createSammelanObject(opts = {}) {
      const year = Number(opts.year) || 2027;
      const editionNo = Number(opts.editionNo) || 20;
      const defTitle = `${toMarathiDigits(editionNo)} वे वार्षिक स्नेहसंमेलन ${toMarathiDigits(year)}`;
      return {
        id: opts.id || `SMM_${year}_${Date.now()}`,
        editionNo,
        year,
        title: opts.title || defTitle,
        eventDate: opts.eventDate || (year === 2027 ? 'रविवार, २४ जानेवारी २०२७' : `जानेवारी ${toMarathiDigits(year)}`),
        eventDateISO: opts.eventDateISO || `${year}-01-24T09:00:00+05:30`,
        venue: opts.venue || 'नरोत्तम झवेरी हॉल, पालडी, अहमदाबाद',
        varganiPrefix: opts.varganiPrefix || `SMM-${year}-`,
        donationPrefix: opts.donationPrefix || `DON-${year}-`,
        passPrefix: opts.passPrefix || `HK-SMM-${year}-`,
        status: opts.status || 'active',
        closedAt: opts.closedAt || '',
        closedBy: opts.closedBy || '',
        finalAuditSnapshot: opts.finalAuditSnapshot || null,
        registrations: opts.registrations || {
          vargani: [], donations: [], students: [], cultural: [], sweetDonors: [], seniorCitizens: []
        },
        karyakartaDeposits: Array.isArray(opts.karyakartaDeposits) ? opts.karyakartaDeposits : [],
        budget: opts.budget || {
          previousYearBalance: Number(opts.openingBalance) || 0,
          otherDonations: 0,
          expenses: createDefaultExpenseList()
        },
        tasks: Array.isArray(opts.tasks) ? opts.tasks : [],
        runSheet: Array.isArray(opts.runSheet) ? opts.runSheet : [],
        postEventReview: opts.postEventReview || { wentWell: '', mistakes: '', improvements: '' },
        updatedAt: Date.now()
      };
    }

    function ensureMultiSammelanState(targetState) {
      if (!targetState || typeof targetState !== 'object') return;
      if (!Array.isArray(targetState.auditLogs)) targetState.auditLogs = [];
      if (!targetState.trustDetails) targetState.trustDetails = getDefaultState().trustDetails;

      if (!Array.isArray(targetState.sammelans) || targetState.sammelans.length === 0) {
        const sam2027 = createSammelanObject({
          id: 'SMM_2027',
          editionNo: 20,
          year: 2027,
          title: '२० वे वार्षिक स्नेहसंमेलन २०२७',
          eventDate: 'रविवार, २४ जानेवारी २०२७',
          venue: 'नरोत्तम झवेरी हॉल, पालडी, अहमदाबाद',
          varganiPrefix: 'SMM-2027-',
          donationPrefix: 'DON-2027-',
          passPrefix: 'HK-SMM-2027-',
          status: 'active',
          registrations: targetState.registrations || getDefaultState().registrations,
          karyakartaDeposits: targetState.karyakartaDeposits || [],
          budget: targetState.budget || getDefaultState().budget,
          tasks: targetState.tasks || getDefaultState().tasks,
          runSheet: targetState.runSheet || getDefaultState().runSheet,
          postEventReview: targetState.postEventReview || getDefaultState().postEventReview
        });
        targetState.sammelans = [sam2027];
        targetState.activeSammelanId = sam2027.id;
      }

      if (!targetState.activeSammelanId || !targetState.sammelans.some(s => s.id === targetState.activeSammelanId)) {
        targetState.activeSammelanId = targetState.sammelans[0].id;
      }

      const active = targetState.sammelans.find(s => s.id === targetState.activeSammelanId) || targetState.sammelans[0];
      if (!active.registrations) active.registrations = { vargani: [], donations: [], students: [], cultural: [], sweetDonors: [], seniorCitizens: [] };
      if (!active.budget) active.budget = { previousYearBalance: 0, otherDonations: 0, expenses: createDefaultExpenseList() };
      if (!Array.isArray(active.karyakartaDeposits)) active.karyakartaDeposits = [];
      if (!Array.isArray(active.tasks)) active.tasks = [];
      if (!Array.isArray(active.runSheet)) active.runSheet = [];
      if (!active.postEventReview) active.postEventReview = { wentWell: '', mistakes: '', improvements: '' };

      targetState.registrations = active.registrations;
      targetState.budget = active.budget;
      targetState.karyakartaDeposits = active.karyakartaDeposits;
      targetState.tasks = active.tasks;
      targetState.runSheet = active.runSheet;
      targetState.postEventReview = active.postEventReview;
    }

    function getActiveSammelan() {
      ensureMultiSammelanState(state);
      return state.sammelans.find(s => s.id === state.activeSammelanId) || state.sammelans[0];
    }

    function isActiveSammelanLocked() {
      const sam = getActiveSammelan();
      return sam && sam.status === 'completed';
    }

    function syncActiveSammelanBrandingUI() {
      const sam = getActiveSammelan();
      const subtitle = `${sam.title} • अहमदाबाद`;
      const spEl = document.getElementById('splash-sammelan-subtitle');
      if (spEl) spEl.textContent = subtitle;
      const lgEl = document.getElementById('login-sammelan-subtitle');
      if (lgEl) lgEl.textContent = subtitle;
      const hdrBtn = document.getElementById('header-active-sammelan-btn');
      if (hdrBtn) {
        const lockIcon = sam.status === 'completed' ? '🔒 ' : '📅 ';
        hdrBtn.textContent = `${lockIcon}${sam.title}`;
        hdrBtn.className = sam.status === 'completed'
          ? 'px-2.5 py-1.5 text-[11px] sm:text-xs font-bold text-emerald-950 bg-emerald-50 border border-emerald-300 rounded hover:bg-emerald-100 transition max-w-[65vw] truncate'
          : 'px-2.5 py-1.5 text-[11px] sm:text-xs font-bold text-amber-950 bg-amber-50 border border-amber-300 rounded hover:bg-amber-100 transition max-w-[65vw] truncate';
      }
      document.title = `${(state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust'} — ${sam.title}`;
    }

    function switchActiveSammelan(sammelanId) {
      ensureMultiSammelanState(state);
      const target = state.sammelans.find(s => s.id === sammelanId);
      if (!target) return;
      state.activeSammelanId = target.id;
      ensureMultiSammelanState(state);
      syncActiveSammelanBrandingUI();
      saveState();
      renderAll();
      showToast(`✔ सक्रिय संमेलन बदलले: ${target.title}`);
    }

    function appendAuditLog(actionType, moduleName, summary) {
      if (!Array.isArray(state.auditLogs)) state.auditLogs = [];
      const sam = getActiveSammelan();
      state.auditLogs.unshift({
        id: uid('AUD'),
        sammelanId: sam.id,
        sammelanTitle: sam.title,
        timestamp: new Date().toLocaleString('mr-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        ts: Date.now(),
        actorName: (typeof userSession !== 'undefined' && userSession.name) ? userSession.name : ((typeof userSession !== 'undefined' && userSession.role) || 'System'),
        actorRole: (typeof userSession !== 'undefined' && userSession.role) || 'system',
        actionType,
        moduleName,
        summary
      });
      if (state.auditLogs.length > 1000) state.auditLogs = state.auditLogs.slice(0, 1000);
    }

    function refreshOpenReceiptAndPassModals(recordId) {
      if (!recordId) return;
      const recModal = document.getElementById('receipt-modal');
      if (recModal && !recModal.classList.contains('hidden')) {
        if ((state.registrations.vargani || []).some(x => x.id === recordId)) {
          openReceiptModal(recordId);
        } else if ((state.registrations.donations || []).some(x => x.id === recordId)) {
          openDonationReceiptModal(recordId);
        }
      }
      const passModal = document.getElementById('haldi-pass-modal');
      if (passModal && !passModal.classList.contains('hidden')) {
        if ((state.registrations.vargani || []).some(x => x.id === recordId)) {
          openHaldiPassModal(recordId);
        }
      }
    }

    // ==================== EXPENSE & BUDGET HANDLERS ====================
    function updatePreviousYearBalance(val) {
      if (isActiveSammelanLocked()) {
        showToast('हे संमेलन ऑडिटसाठी लॉक आहे. बदल करण्यासाठी आधी अनलॉक करा.', true);
        renderAll();
        return;
      }
      state.budget.previousYearBalance = Number(val) || 0;
      appendAuditLog('UPDATE', 'Budget', `मागील वर्षीची शिल्लक (Opening Balance) अपडेट: ${formatINR(state.budget.previousYearBalance)}`);
      saveState();
      renderAll();
    }

    function updateOtherDonations(val) {
      if (isActiveSammelanLocked()) {
        showToast('हे संमेलन ऑडिटसाठी लॉक आहे. बदल करण्यासाठी आधी अनलॉक करा.', true);
        renderAll();
        return;
      }
      state.budget.otherDonations = Math.max(0, Number(val) || 0);
      appendAuditLog('UPDATE', 'Budget', `इतर प्रायोजकत्व / जमा अपडेट: ${formatINR(state.budget.otherDonations)}`);
      saveState();
      renderAll();
    }

    function updateExpense(id, field, value, shouldRender = true) {
      if (isActiveSammelanLocked()) {
        showToast('हे संमेलन ऑडिटसाठी लॉक आहे. बदल करण्यासाठी आधी अनलॉक करा.', true);
        if (shouldRender) renderAll();
        return;
      }
      const ex = (state.budget.expenses || []).find(x => x.id === id);
      if (!ex) return;
      ex[field] = value;
      ex.updatedAt = Date.now();
      if (shouldRender) {
        appendAuditLog('UPDATE', 'Expense', `खर्च अपडेट (${ex.category}): ${field} = ${value}`);
      }
      saveState();
      if (shouldRender) renderAll();
    }

    function addExpense() {
      if (isActiveSammelanLocked()) {
        showToast('हे संमेलन ऑडिटसाठी लॉक आहे. बदल करण्यासाठी आधी अनलॉक करा.', true);
        return;
      }
      const cat = requireInput('ex-cat', 'खर्चाचा विषय');
      if (!cat) return;
      const vendor = (document.getElementById('ex-ven')?.value || '').trim();
      const estimated = Math.max(0, Number(document.getElementById('ex-est')?.value) || 0);
      const actual = Math.max(0, Number(document.getElementById('ex-act')?.value) || 0);
      const newEx = {
        id: uid('E'),
        category: cat,
        vendor,
        voucherNo: '',
        paymentMode: 'Cash',
        estimated,
        actual,
        advance: 0,
        status: actual > 0 ? 'पूर्ण भरले' : 'बाकी',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      if (!Array.isArray(state.budget.expenses)) state.budget.expenses = [];
      state.budget.expenses.push(newEx);
      appendAuditLog('CREATE', 'Expense', `नवीन खर्च जोडला: ${cat} — प्रत्यक्ष ${formatINR(actual)}`);
      saveState();
      renderAll();
      showToast('✔ नवीन खर्च नोंदवला गेला');
    }

    function deleteExpense(id) {
      if (isActiveSammelanLocked()) {
        showToast('हे संमेलन ऑडिटसाठी लॉक आहे.', true);
        return;
      }
      const ex = (state.budget.expenses || []).find(x => x.id === id);
      openConfirmModal('खर्च नोंद काढायची का?', `"${ex ? ex.category : ''}" ही खर्च नोंद कायमची हटवायची का?`, () => {
        markDeleted(id);
        state.budget.expenses = (state.budget.expenses || []).filter(x => x.id !== id);
        appendAuditLog('DELETE', 'Expense', `खर्च नोंद हटवली: ${ex ? ex.category : id}`);
        saveState();
        renderAll();
        showToast('खर्च नोंद हटवली गेली');
      });
    }

    // ==================== SAMMELAN METRICS FOR ANY SAMMELAN ====================
    function computeSammelanMetrics(sam) {
      const reg = (sam && sam.registrations) || {};
      const bud = (sam && sam.budget) || {};
      const vList = Array.isArray(reg.vargani) ? reg.vargani : [];
      const dList = Array.isArray(reg.donations) ? reg.donations : [];
      const eList = Array.isArray(bud.expenses) ? bud.expenses : [];

      const varganiPaid = vList.filter(v => v.status === 'Paid').reduce((s, v) => s + getVarganiParts(v).totalAmt, 0);
      const varganiPending = vList.filter(v => v.status !== 'Paid').reduce((s, v) => s + getVarganiParts(v).totalAmt, 0);
      const donationsPaid = dList.filter(d => d.status === 'Paid').reduce((s, d) => s + (Number(d.amount) || 0), 0);
      const donationsPending = dList.filter(d => d.status !== 'Paid').reduce((s, d) => s + (Number(d.amount) || 0), 0);
      const previousYearBalance = Number(bud.previousYearBalance) || 0;
      const otherDonations = Number(bud.otherDonations) || 0;
      const currentYearIncome = varganiPaid + donationsPaid + otherDonations;
      const totalIncome = previousYearBalance + currentYearIncome;
      const totalEstimated = eList.reduce((s, e) => s + (Number(e.estimated) || 0), 0);
      const totalActual = eList.reduce((s, e) => s + (Number(e.actual) || 0), 0);
      const totalAdvance = eList.reduce((s, e) => s + (Number(e.advance) || 0), 0);
      const netBalance = totalIncome - totalActual;
      const totalHeadcount = vList.reduce((s, v) => s + (Number(v.familyCount) || 0), 0);

      let upiTotal = 0, cashTotal = 0, bankTotal = 0;
      vList.filter(v => v.status === 'Paid').forEach(v => {
        const a = getVarganiParts(v).totalAmt;
        const m = String(v.mode || 'Cash').toLowerCase();
        if (m === 'upi') upiTotal += a;
        else if (m === 'cash') cashTotal += a;
        else bankTotal += a;
      });
      dList.filter(d => d.status === 'Paid').forEach(d => {
        const a = Number(d.amount) || 0;
        const m = String(d.mode || 'Cash').toLowerCase();
        if (m === 'upi') upiTotal += a;
        else if (m === 'cash') cashTotal += a;
        else bankTotal += a;
      });

      return {
        varganiCount: vList.length,
        donationCount: dList.length,
        expenseCount: eList.length,
        varganiPaid, varganiPending, donationsPaid, donationsPending,
        previousYearBalance, otherDonations, currentYearIncome, totalIncome,
        totalEstimated, totalActual, totalAdvance, netBalance, totalHeadcount,
        upiTotal, cashTotal, bankTotal
      };
    }

    // ==================== NEW SAMMELAN & TRUST PROFILE MODALS ====================
    function openNewSammelanModal() {
      if (!isKhajindarOrAdmin()) {
        showToast('फक्त अध्यक्ष किंवा खजिनदार नवीन संमेलन तयार करू शकतात.', true);
        return;
      }
      ensureMultiSammelanState(state);
      const sorted = [...state.sammelans].sort((a, b) => (b.year || 0) - (a.year || 0));
      const latest = sorted[0];
      const nextEd = latest ? (Number(latest.editionNo) || 20) + 1 : 21;
      const nextYr = latest ? (Number(latest.year) || 2027) + 1 : 2028;
      const latestMetrics = latest ? computeSammelanMetrics(latest) : { netBalance: 0 };

      document.getElementById('ns-edition').value = nextEd;
      document.getElementById('ns-year').value = nextYr;
      document.getElementById('ns-title').value = `${toMarathiDigits(nextEd)} वे वार्षिक स्नेहसंमेलन ${toMarathiDigits(nextYr)}`;
      document.getElementById('ns-date').value = `जानेवारी ${toMarathiDigits(nextYr)}`;
      document.getElementById('ns-venue').value = latest ? latest.venue : 'नरोत्तम झवेरी हॉल, पालडी, अहमदाबाद';
      document.getElementById('ns-vprefix').value = `SMM-${nextYr}-`;
      document.getElementById('ns-dprefix').value = `DON-${nextYr}-`;
      document.getElementById('ns-status').value = 'upcoming';
      document.getElementById('ns-opening').value = Math.max(0, Math.round(latestMetrics.netBalance || 0));
      document.getElementById('ns-set-active').checked = false;

      const modal = document.getElementById('new-sammelan-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeNewSammelanModal() {
      const modal = document.getElementById('new-sammelan-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function autoFillNewSammelanDefaults() {
      const ed = Number(document.getElementById('ns-edition').value) || 0;
      const yr = Number(document.getElementById('ns-year').value) || 0;
      if (ed > 0 && yr > 2000) {
        document.getElementById('ns-title').value = `${toMarathiDigits(ed)} वे वार्षिक स्नेहसंमेलन ${toMarathiDigits(yr)}`;
        document.getElementById('ns-vprefix').value = `SMM-${yr}-`;
        document.getElementById('ns-dprefix').value = `DON-${yr}-`;
      }
    }

    function createNewSammelanFromModal() {
      const editionNo = Number(document.getElementById('ns-edition').value) || 0;
      const year = Number(document.getElementById('ns-year').value) || 0;
      const title = requireInput('ns-title', 'संमेलनाचे नाव');
      if (!title || !year) return;

      const newSam = createSammelanObject({
        id: `SMM_${year}_${Date.now().toString(36)}`,
        editionNo: editionNo || 21,
        year,
        title,
        eventDate: document.getElementById('ns-date').value.trim() || `जानेवारी ${toMarathiDigits(year)}`,
        venue: document.getElementById('ns-venue').value.trim() || 'अहमदाबाद',
        varganiPrefix: document.getElementById('ns-vprefix').value.trim() || `SMM-${year}-`,
        donationPrefix: document.getElementById('ns-dprefix').value.trim() || `DON-${year}-`,
        passPrefix: `HK-SMM-${year}-`,
        status: document.getElementById('ns-status').value || 'upcoming',
        openingBalance: Number(document.getElementById('ns-opening').value) || 0
      });

      state.sammelans.push(newSam);
      if (document.getElementById('ns-set-active').checked) {
        state.activeSammelanId = newSam.id;
        ensureMultiSammelanState(state);
        syncActiveSammelanBrandingUI();
      }
      selectedAuditSammelanId = newSam.id;
      appendAuditLog('NEW_SAMMELAN', 'Sammelan', `नवीन संमेलन तयार केले: ${newSam.title} (Opening: ${formatINR(newSam.budget.previousYearBalance)})`);
      saveState();
      closeNewSammelanModal();
      renderAll();
      showToast(`✔ "${newSam.title}" यादीत जोडले गेले!`);
    }

    function openTrustProfileModal() {
      if (!isKhajindarOrAdmin()) {
        showToast('फक्त अध्यक्ष (Admin) किंवा खजिनदार (Khajanchi) ट्रस्टची माहिती व Membership Fee बदलू शकतात.', true);
        return;
      }
      const td = state.trustDetails || {};
      document.getElementById('tp-name').value = td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust';
      document.getElementById('tp-regno').value = td.regNo || 'GUJ/23664/AHMEDABAD';
      document.getElementById('tp-socno').value = td.societyRegNo || 'F/23245/Ahmedabad';
      document.getElementById('tp-regdate').value = td.societyRegDate || '30/10/2026';
      document.getElementById('tp-pan').value = td.panNo || '';
      document.getElementById('tp-80g').value = td.cert80G || '';
      document.getElementById('tp-upi').value = td.upiId || TRUST_UPI_ID;
      const feeEl = document.getElementById('tp-new-member-fee');
      if (feeEl) feeEl.value = getNewMemberFeeAmount();
      document.getElementById('tp-bank').value = td.bankDetails || '';
      document.getElementById('tp-address').value = td.officeAddress || 'अहमदाबाद, गुजरात • malvanisamaj219@gmail.com';

      const modal = document.getElementById('trust-profile-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeTrustProfileModal() {
      const modal = document.getElementById('trust-profile-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    function saveTrustProfileFromModal() {
      const name = requireInput('tp-name', 'ट्रस्टचे नाव');
      if (!name) return;
      state.trustDetails = {
        ...(state.trustDetails || {}),
        trustNameEnglish: name,
        regNo: document.getElementById('tp-regno').value.trim() || 'GUJ/23664/AHMEDABAD',
        societyRegNo: document.getElementById('tp-socno').value.trim() || 'F/23245/Ahmedabad',
        societyRegDate: document.getElementById('tp-regdate').value.trim() || '30/10/2026',
        panNo: document.getElementById('tp-pan').value.trim().toUpperCase(),
        cert80G: document.getElementById('tp-80g').value.trim(),
        upiId: document.getElementById('tp-upi').value.trim() || TRUST_UPI_ID,
        bankDetails: document.getElementById('tp-bank').value.trim(),
        officeAddress: document.getElementById('tp-address').value.trim(),
        newMemberFee: Math.max(1, Number(document.getElementById('tp-new-member-fee')?.value || 1000)),
        updatedAt: Date.now()
      };
      const updatedFee = state.trustDetails.newMemberFee;
      if (Array.isArray(state.memberAccounts)) {
        state.memberAccounts.forEach(m => {
          if (m && (m.status === 'payment_pending' || m.feeStatus === 'unpaid' || m.feeStatus === 'exempt' && m.memberType === 'new')) {
            m.feeAmount = updatedFee;
          }
        });
      }
      appendAuditLog('TRUST_UPDATE', 'TrustProfile', `ट्रस्ट प्रोफाइल व New Member Fee (₹${updatedFee}) अपडेट: ${name} (${state.trustDetails.regNo})`);
      saveState();
      syncActiveSammelanBrandingUI();
      closeTrustProfileModal();
      renderAll();
      showToast('✔ ट्रस्टची माहिती सेव्ह झाली — सर्व पावत्या व ऑडिटवर आपोआप दिसेल!');
    }

    function finalizeSammelanAudit(sammelanId) {
      if (!isKhajindarOrAdmin()) {
        showToast('फक्त अध्यक्ष किंवा खजिनदार संमेलन ऑडिट फायनल करू शकतात.', true);
        return;
      }
      const sam = state.sammelans.find(s => s.id === sammelanId);
      if (!sam) return;
      openConfirmModal(
        `"${sam.title}" पूर्ण व ऑडिट-रेडी म्हणून सेव्ह करायचे का?`,
        'संमेलन पूर्ण केल्यावर त्याचा अंतिम हिशेब ऑडिटसाठी सेव्ह व लॉक केला जाईल. भविष्यात कधीही या नावावर क्लिक करून पूर्ण ऑडिट हिशेब पाहता व प्रिंट करता येईल.',
        () => {
          const metrics = computeSammelanMetrics(sam);
          sam.status = 'completed';
          sam.closedAt = new Date().toLocaleString('mr-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
          sam.closedBy = userSession.name || userSession.role || 'Admin';
          sam.finalAuditSnapshot = {
            savedName: sam.title,
            finalizedAt: sam.closedAt,
            finalizedBy: sam.closedBy,
            trustRegNo: (state.trustDetails && state.trustDetails.regNo) || 'GUJ/23664/AHMEDABAD',
            societyRegNo: (state.trustDetails && state.trustDetails.societyRegNo) || 'F/23245/Ahmedabad',
            metrics
          };
          selectedAuditSammelanId = sam.id;
          appendAuditLog('FINALIZE', 'Sammelan', `"${sam.title}" चा हिशेब ऑडिट-रेडी म्हणून फायनल व लॉक केला (निव्वळ शिल्लक: ${formatINR(metrics.netBalance)})`);
          saveState();
          syncActiveSammelanBrandingUI();
          renderAll();
          showToast(`✔ "${sam.title}" ऑडिट-रेडी म्हणून सेव्ह झाले!`);
        }
      );
    }

    function unlockSammelanAudit(sammelanId) {
      if (!isAdminRole()) {
        showToast('फक्त अध्यक्ष (Admin) लॉक केलेले संमेलन अनलॉक करू शकतात.', true);
        return;
      }
      const sam = state.sammelans.find(s => s.id === sammelanId);
      if (!sam) return;
      sam.status = 'active';
      appendAuditLog('UNLOCK', 'Sammelan', `"${sam.title}" ऑडिट एडिटसाठी अनलॉक केले.`);
      saveState();
      syncActiveSammelanBrandingUI();
      renderAll();
      showToast(`🔓 "${sam.title}" पुन्हा संपादनासाठी खुले झाले.`);
    }

    function selectAuditSammelan(sammelanId) {
      selectedAuditSammelanId = sammelanId;
      renderAll();
      setTimeout(() => {
        document.getElementById('sammelan-audit-detail-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }

    // ==================== AUDIT-READY REPORT HTML, PRINT & CSV EXPORT ====================
    function buildSammelanAuditReportHTML(sam, isPrintMode = false) {
      const td = state.trustDetails || {};
      const m = computeSammelanMetrics(sam);
      const vList = (sam.registrations && sam.registrations.vargani) || [];
      const dList = (sam.registrations && sam.registrations.donations) || [];
      const eList = (sam.budget && sam.budget.expenses) || [];
      const logs = (state.auditLogs || []).filter(l => l.sammelanId === sam.id);
      const todayStr = new Date().toLocaleDateString('mr-IN');

      return `
        <div class="space-y-5 bg-white ${isPrintMode ? 'p-1' : 'p-4 sm:p-6 rounded-2xl border-2 border-navy/25 shadow-sm'}">
          <div class="border-b-2 border-navy pb-3 flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-3">
              <img src="${OFFICIAL_LOGO_URL}" alt="लोगो" class="w-14 h-14 object-contain shrink-0" />
              <div>
                <div class="text-[10px] font-bold uppercase tracking-wider text-bhagwa-dark">TRUST AUDIT-READY FINANCIAL STATEMENT • लेखापरीक्षण अहवाल</div>
                <h2 class="text-lg sm:text-xl font-bold text-navy">${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</h2>
                <div class="text-[11px] font-semibold text-gray-700">
                  Trust Reg. No.: ${esc(td.regNo || 'GUJ/23664/AHMEDABAD')} • Society Reg. No.: ${esc(td.societyRegNo || 'F/23245/Ahmedabad')} (Dt. ${esc(td.societyRegDate || '30/10/2026')})
                  ${td.panNo ? ` • PAN: ${esc(td.panNo)}` : ''}${td.cert80G ? ` • 12A/80G: ${esc(td.cert80G)}` : ''}
                </div>
                <div class="text-xs font-bold text-emerald-800 mt-1">
                  संमेलन: ${esc(sam.title)} • 📅 ${esc(sam.eventDate)} • 📍 ${esc(sam.venue)}
                </div>
                ${td.bankDetails ? `<div class="text-[11px] text-gray-600">बँक तपशील: ${esc(td.bankDetails)}</div>` : ''}
              </div>
            </div>
            <div class="text-right text-xs">
              <span class="inline-block px-2.5 py-1 rounded-full font-bold ${sam.status === 'completed' ? 'bg-emerald-100 text-emerald-900 border border-emerald-300' : 'bg-amber-100 text-amber-900 border border-amber-300'}">
                ${sam.status === 'completed' ? '✔ पूर्ण / Audit Locked' : '● चालू संमेलन (Draft Audit)'}
              </span>
              ${sam.closedAt ? `<div class="text-[10px] text-gray-500 mt-1">फायनल दिनांक: ${esc(sam.closedAt)}</div>` : `<div class="text-[10px] text-gray-500 mt-1">अहवाल दिनांक: ${todayStr}</div>`}
            </div>
          </div>

          ${!isPrintMode ? `
          <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-navy-subtle/70 border border-navy/15 no-print">
            <div class="text-xs font-semibold text-navy">या संमेलनाचा ऑडिट अहवाल प्रिंट करा किंवा Excel (CSV) डाउनलोड करा:</div>
            <div class="flex flex-wrap gap-2">
              <button type="button" onclick="printSingleSammelanAudit('${sam.id}')" class="px-3.5 py-1.5 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light">
                🖨️ ऑडिट अहवाल प्रिंट / PDF
              </button>
              <button type="button" onclick="exportSammelanAuditCSV('${sam.id}')" class="px-3.5 py-1.5 text-xs font-bold text-emerald-900 bg-emerald-100 border border-emerald-300 rounded-full hover:bg-emerald-200">
                ⬇ Excel / CSV डाउनलोड
              </button>
              ${sam.status !== 'completed'
                ? `<button type="button" onclick="finalizeSammelanAudit('${sam.id}')" class="px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-700 rounded-full hover:bg-emerald-800">✔ संमेलन पूर्ण व ऑडिट लॉक करा</button>`
                : (isAdminRole() ? `<button type="button" onclick="unlockSammelanAudit('${sam.id}')" class="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-full hover:bg-amber-200">🔓 अनलॉक (Admin)</button>` : '')
              }
            </div>
          </div>` : ''}

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div class="p-3 rounded-xl border border-amber-200 bg-amber-50/70">
              <div class="text-amber-900 font-semibold">मागील शिल्लक (Opening)</div>
              <div class="text-base font-bold text-amber-950 mt-0.5">${formatINR(m.previousYearBalance)}</div>
            </div>
            <div class="p-3 rounded-xl border border-emerald-200 bg-emerald-50/70">
              <div class="text-emerald-900 font-semibold">एकूण जमा (Total Income)</div>
              <div class="text-base font-bold text-emerald-900 mt-0.5">${formatINR(m.totalIncome)}</div>
              <div class="text-[10px] text-emerald-700">वर्गणी: ${formatINR(m.varganiPaid)} • देणगी: ${formatINR(m.donationsPaid + m.otherDonations)}</div>
            </div>
            <div class="p-3 rounded-xl border border-red-200 bg-red-50/60">
              <div class="text-red-900 font-semibold">एकूण प्रत्यक्ष खर्च (Expenses)</div>
              <div class="text-base font-bold text-red-800 mt-0.5">${formatINR(m.totalActual)}</div>
              <div class="text-[10px] text-red-700">अंदाजित: ${formatINR(m.totalEstimated)} • आगाऊ: ${formatINR(m.totalAdvance)}</div>
            </div>
            <div class="p-3 rounded-xl border border-navy/30 bg-navy-subtle/70">
              <div class="text-navy font-semibold">अंतिम शिल्लक (Closing Balance)</div>
              <div class="text-base font-bold ${m.netBalance >= 0 ? 'text-emerald-800' : 'text-red-700'} mt-0.5">${formatINR(m.netBalance)}</div>
              <div class="text-[10px] text-gray-600">UPI: ${formatINR(m.upiTotal)} • Cash: ${formatINR(m.cashTotal)} • Bank: ${formatINR(m.bankTotal)}</div>
            </div>
          </div>

          <div class="space-y-1.5">
            <h3 class="text-sm font-bold text-navy">१. वर्गणी पावती रजिस्टर (Vargani Receipts — ${vList.length} नोंदी)</h3>
            <div class="overflow-x-auto border border-gray-200 rounded-xl">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th class="py-2 px-2.5">पावती क्र.</th>
                    <th class="py-2 px-2.5">दिनांक</th>
                    <th class="py-2 px-2.5">सदस्याचे नाव</th>
                    <th class="py-2 px-2.5">मोबाईल</th>
                    <th class="py-2 px-2.5">माध्यम</th>
                    <th class="py-2 px-2.5">स्थिती</th>
                    <th class="py-2 px-2.5">स्वीकारणारे</th>
                    <th class="py-2 px-2.5 text-right">रक्कम (₹)</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                  ${vList.length ? vList.map(v => `
                    <tr>
                      <td class="py-1.5 px-2.5 font-mono font-semibold text-navy">${esc(v.receiptNo || '-')}</td>
                      <td class="py-1.5 px-2.5">${esc(v.date || '-')}</td>
                      <td class="py-1.5 px-2.5 font-medium">${esc(v.name)}</td>
                      <td class="py-1.5 px-2.5">${esc(v.mobile || '-')}</td>
                      <td class="py-1.5 px-2.5">${esc(v.mode || 'Cash')}</td>
                      <td class="py-1.5 px-2.5">${v.status === 'Paid' ? 'जमा (Paid)' : 'बाकी (Pending)'}</td>
                      <td class="py-1.5 px-2.5">${esc(v.receiverName || '-')}</td>
                      <td class="py-1.5 px-2.5 text-right font-bold">${formatINR(getVarganiParts(v).totalAmt)}</td>
                    </tr>`).join('') : '<tr><td colspan="8" class="py-3 text-center text-gray-400">या संमेलनात अद्याप वर्गणी नोंदी नाहीत.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div class="space-y-1.5">
            <h3 class="text-sm font-bold text-navy">२. देणगी पावती रजिस्टर (Donation Receipts — ${dList.length} नोंदी)</h3>
            <div class="overflow-x-auto border border-gray-200 rounded-xl">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th class="py-2 px-2.5">पावती क्र.</th>
                    <th class="py-2 px-2.5">दिनांक</th>
                    <th class="py-2 px-2.5">देणगीदाराचे नाव</th>
                    <th class="py-2 px-2.5">हेतू (Purpose)</th>
                    <th class="py-2 px-2.5">माध्यम</th>
                    <th class="py-2 px-2.5">स्थिती</th>
                    <th class="py-2 px-2.5">स्वीकारणारे</th>
                    <th class="py-2 px-2.5 text-right">रक्कम (₹)</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                  ${dList.length ? dList.map(d => `
                    <tr>
                      <td class="py-1.5 px-2.5 font-mono font-semibold text-navy">${esc(d.receiptNo || '-')}</td>
                      <td class="py-1.5 px-2.5">${esc(d.date || '-')}</td>
                      <td class="py-1.5 px-2.5 font-medium">${esc(d.name)}</td>
                      <td class="py-1.5 px-2.5">${esc(d.purpose || '-')}</td>
                      <td class="py-1.5 px-2.5">${esc(d.mode || 'Cash')}</td>
                      <td class="py-1.5 px-2.5">${d.status === 'Paid' ? 'जमा (Paid)' : 'बाकी (Pending)'}</td>
                      <td class="py-1.5 px-2.5">${esc(d.receiverName || '-')}</td>
                      <td class="py-1.5 px-2.5 text-right font-bold">${formatINR(d.amount || 0)}</td>
                    </tr>`).join('') : '<tr><td colspan="8" class="py-3 text-center text-gray-400">या संमेलनात अद्याप देणगी नोंदी नाहीत.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div class="space-y-1.5">
            <h3 class="text-sm font-bold text-navy">३. खर्च व व्हाउचर रजिस्टर (Expenses & Vouchers — ${eList.length} नोंदी)</h3>
            <div class="overflow-x-auto border border-gray-200 rounded-xl">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th class="py-2 px-2.5">#</th>
                    <th class="py-2 px-2.5">खर्चाचा विषय</th>
                    <th class="py-2 px-2.5">विक्रेता / तपशील</th>
                    <th class="py-2 px-2.5">व्हाउचर/बिल क्र.</th>
                    <th class="py-2 px-2.5">माध्यम</th>
                    <th class="py-2 px-2.5 text-right">अंदाजित (₹)</th>
                    <th class="py-2 px-2.5 text-right">प्रत्यक्ष खर्च (₹)</th>
                    <th class="py-2 px-2.5">स्थिती</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                  ${eList.map((e, idx) => `
                    <tr>
                      <td class="py-1.5 px-2.5 text-gray-500">${idx + 1}</td>
                      <td class="py-1.5 px-2.5 font-medium">${esc(e.category)}</td>
                      <td class="py-1.5 px-2.5">${esc(e.vendor || '-')}</td>
                      <td class="py-1.5 px-2.5 font-mono">${esc(e.voucherNo || '-')}</td>
                      <td class="py-1.5 px-2.5">${esc(e.paymentMode || 'Cash')}</td>
                      <td class="py-1.5 px-2.5 text-right">${formatINR(e.estimated || 0)}</td>
                      <td class="py-1.5 px-2.5 text-right font-bold text-navy">${formatINR(e.actual || 0)}</td>
                      <td class="py-1.5 px-2.5">${esc(e.status || 'बाकी')}</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="space-y-1.5">
            <h3 class="text-sm font-bold text-navy">४. ऑडिट बदल नोंद (Audit Trail / Change Log — ${logs.length} नोंदी)</h3>
            <div class="overflow-x-auto border border-gray-200 rounded-xl max-h-64 overflow-y-auto">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th class="py-2 px-2.5">दिनांक व वेळ</th>
                    <th class="py-2 px-2.5">वापरकर्ता (रोल)</th>
                    <th class="py-2 px-2.5">क्रिया</th>
                    <th class="py-2 px-2.5">तपशील</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100">
                  ${logs.length ? logs.slice(0, 60).map(l => `
                    <tr>
                      <td class="py-1.5 px-2.5 whitespace-nowrap text-gray-600">${esc(l.timestamp)}</td>
                      <td class="py-1.5 px-2.5 font-medium">${esc(l.actorName)} <span class="text-[10px] text-gray-500">(${esc(l.actorRole)})</span></td>
                      <td class="py-1.5 px-2.5 font-mono font-bold text-navy">${esc(l.actionType)}</td>
                      <td class="py-1.5 px-2.5">${esc(l.summary)}</td>
                    </tr>`).join('') : '<tr><td colspan="4" class="py-3 text-center text-gray-400">या संमेलनासाठी अद्याप बदल लॉग नाही.</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-8 mt-4 border-t border-dashed border-gray-300 text-center text-xs">
            <div>
              <div class="h-8"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">खजिनदार (Treasurer)</div>
              <div class="text-[10px] text-gray-500">${esc(getOrgLeadership().treasurerName || '')}</div>
            </div>
            <div>
              <div class="h-8"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">सेक्रेटरी (Secretary)</div>
              <div class="text-[10px] text-gray-500">${esc(getOrgLeadership().secretaryName || '')}</div>
            </div>
            <div>
              <div class="h-8"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">अध्यक्ष (President)</div>
              <div class="text-[10px] text-gray-500">${esc(getOrgLeadership().presidentName || '')}</div>
            </div>
            <div>
              <div class="h-8"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">लेखापरीक्षक (Auditor / CA)</div>
              <div class="text-[10px] text-gray-500">शिक्का व स्वाक्षरी</div>
            </div>
          </div>
        </div>
      `;
    }

    function printSingleSammelanAudit(sammelanId) {
      const sam = state.sammelans.find(s => s.id === sammelanId);
      if (!sam) return;
      printMode = 'audit';
      const printEl = document.getElementById('print-report-container');
      printEl.innerHTML = buildSammelanAuditReportHTML(sam, true);
      setTimeout(() => window.print(), 80);
    }

    function exportSammelanAuditCSV(sammelanId) {
      const sam = state.sammelans.find(s => s.id === sammelanId);
      if (!sam) return;
      const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = [
        ['Trust Name', (state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust'],
        ['Trust Reg No', (state.trustDetails && state.trustDetails.regNo) || 'GUJ/23664/AHMEDABAD'],
        ['Society Reg No', (state.trustDetails && state.trustDetails.societyRegNo) || 'F/23245/Ahmedabad'],
        ['Sammelan', sam.title],
        ['Status', sam.status],
        [],
        ['Type', 'Receipt/Voucher No', 'Date', 'Party / Category', 'Mobile / Purpose / Vendor', 'Mode', 'Status', 'Receiver', 'Amount (INR)']
      ];
      ((sam.registrations && sam.registrations.vargani) || []).forEach(v => {
        rows.push(['Vargani', v.receiptNo || '', v.date || '', v.name || '', v.mobile || '', v.mode || '', v.status || '', v.receiverName || '', getVarganiParts(v).totalAmt]);
      });
      ((sam.registrations && sam.registrations.donations) || []).forEach(d => {
        rows.push(['Donation', d.receiptNo || '', d.date || '', d.name || '', d.purpose || '', d.mode || '', d.status || '', d.receiverName || '', Number(d.amount) || 0]);
      });
      ((sam.budget && sam.budget.expenses) || []).forEach(e => {
        rows.push(['Expense', e.voucherNo || '', '', e.category || '', e.vendor || '', e.paymentMode || 'Cash', e.status || '', '', -(Number(e.actual) || 0)]);
      });
      const csvContent = '\uFEFF' + rows.map(r => r.map(csvEsc).join(',')).join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const safeName = `Audit_${sam.year}_${sam.editionNo}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      triggerBlobDownload(blob, `${safeName}.csv`);
      showToast('✔ ऑडिट CSV फाईल डाउनलोड झाली (Excel मध्ये उघडा)');
    }

    // ==================== PAGE 6: SAMMELANS ARCHIVE, FUTURE EVENTS & TRUST AUDIT ====================
    function renderPage6SammelansAndAudit() {
      ensureMultiSammelanState(state);
      const td = state.trustDetails || {};
      const activeId = state.activeSammelanId;
      if (!selectedAuditSammelanId || !state.sammelans.some(s => s.id === selectedAuditSammelanId)) {
        selectedAuditSammelanId = activeId;
      }

      const sortedSammelans = [...state.sammelans].sort((a, b) => (b.year || 0) - (a.year || 0));
      const cardsHtml = sortedSammelans.map(sam => {
        const m = computeSammelanMetrics(sam);
        const isAct = sam.id === activeId;
        const isSel = sam.id === selectedAuditSammelanId;
        const statusBadge = sam.status === 'completed'
          ? '<span class="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">✔ पूर्ण / Audit Ready</span>'
          : sam.status === 'upcoming'
          ? '<span class="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-amber-100 text-amber-800 border border-amber-200">भविष्यातील (Upcoming)</span>'
          : '<span class="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-sky-100 text-sky-800 border border-sky-200">● चालू (Active)</span>';

        return `
          <div class="ufx-card p-4 bg-white border ${isSel ? 'border-navy ring-2 ring-navy/25' : 'border-gray-200'} transition">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="cursor-pointer flex-1" onclick="selectAuditSammelan('${sam.id}')">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="text-base sm:text-lg font-bold text-navy hover:underline">${esc(sam.title)}</h3>
                  ${statusBadge}
                  ${isAct ? '<span class="px-2 py-0.5 text-[10px] font-bold rounded bg-navy text-white">सध्याचे सक्रिय</span>' : ''}
                </div>
                <p class="text-xs text-gray-600 mt-1">📅 ${esc(sam.eventDate)} • 📍 ${esc(sam.venue)} • पावती सिरीज: <span class="font-mono font-semibold">${esc(sam.varganiPrefix)}</span></p>
                <div class="text-[11px] text-navy font-semibold mt-1.5">👉 पूर्ण ऑडिट-रेडी हिशेब पाहण्यासाठी नावावर क्लिक करा</div>
              </div>
              <div class="flex flex-col items-start sm:items-end gap-2">
                <div class="grid grid-cols-3 gap-2 text-center text-[11px] w-full sm:w-auto">
                  <div class="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200">
                    <div class="text-emerald-700">जमा</div>
                    <div class="font-bold text-emerald-900">${formatINR(m.totalIncome)}</div>
                  </div>
                  <div class="px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200">
                    <div class="text-red-700">खर्च</div>
                    <div class="font-bold text-red-900">${formatINR(m.totalActual)}</div>
                  </div>
                  <div class="px-2.5 py-1.5 rounded-lg bg-navy-subtle border border-navy/20">
                    <div class="text-navy">शिल्लक</div>
                    <div class="font-bold text-navy">${formatINR(m.netBalance)}</div>
                  </div>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  <button type="button" onclick="selectAuditSammelan('${sam.id}')" class="px-3 py-1 text-xs font-bold text-navy bg-navy-subtle border border-navy/25 rounded-full hover:bg-navy hover:text-white">
                    📊 ऑडिट हिशेब पहा
                  </button>
                  ${!isAct ? `<button type="button" onclick="switchActiveSammelan('${sam.id}')" class="px-3 py-1 text-xs font-semibold text-gray-800 bg-gray-100 border border-gray-300 rounded-full hover:bg-gray-200">या वर्षात काम करा</button>` : ''}
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');

      const selectedSam = state.sammelans.find(s => s.id === selectedAuditSammelanId) || state.sammelans[0];

      return `
        <div class="space-y-6">
          <div class="mod-page-header">
            <div class="flex items-center gap-3">
              <span class="mod-icon-badge">📊</span>
              <div>
                <h2 class="text-lg sm:text-xl font-bold text-navy">६. सर्व वार्षिक संमेलने व ट्रस्ट ऑडिट केंद्र (Multi-Year Audit Hub)</h2>
                <p class="text-xs text-gray-600 mt-0.5">कोणत्याही वर्षाच्या संमेलनाच्या नावावर क्लिक करा आणि संपूर्ण ऑडिट-रेडी हिशेब पहा, प्रिंट किंवा Excel डाउनलोड करा.</p>
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              ${isKhajindarOrAdmin() ? `<button type="button" onclick="openTrustProfileModal()" class="px-3.5 py-2 text-xs font-semibold text-navy bg-white border border-navy/30 rounded-full hover:bg-navy-subtle">🏛️ ट्रस्ट माहिती व Fee एडिट</button>` : ''}
              ${isKhajindarOrAdmin() ? `<button type="button" onclick="openNewSammelanModal()" class="px-4 py-2 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light shadow-xs">+ नवीन संमेलन जोडा (२०२८ / पुढे)</button>` : ''}
            </div>
          </div>

          <div class="p-4 rounded-2xl border border-gold/40 bg-amber-50/50 text-xs flex flex-wrap items-center justify-between gap-3">
            <div>
              <div class="font-bold text-navy text-sm">${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</div>
              <div class="text-gray-700 mt-0.5">
                Trust Reg. No.: <strong>${esc(td.regNo || 'GUJ/23664/AHMEDABAD')}</strong> • Society Reg. No.: <strong>${esc(td.societyRegNo || 'F/23245/Ahmedabad')}</strong> (Dt. ${esc(td.societyRegDate || '30/10/2026')})
                ${td.panNo ? ` • PAN: <strong class="font-mono">${esc(td.panNo)}</strong>` : ''}
              </div>
              ${td.bankDetails ? `<div class="text-gray-600 mt-0.5">🏦 बँक: ${esc(td.bankDetails)}</div>` : ''}
            </div>
            <div class="text-[11px] font-semibold text-emerald-800 bg-emerald-100/80 border border-emerald-200 px-3 py-1.5 rounded-xl">
              एकूण संमेलने: ${state.sammelans.length} • ऑडिट लॉग नोंदी: ${(state.auditLogs || []).length}
            </div>
          </div>

          <section class="space-y-3">
            <h3 class="text-sm font-bold text-navy">सर्व वार्षिक संमेलनांची यादी (Past, Current & Future Sammelans):</h3>
            <div class="space-y-3">${cardsHtml}</div>
          </section>

          <section id="sammelan-audit-detail-panel" class="space-y-3 pt-2">
            ${isKhajindarOrAdmin()
              ? buildSammelanAuditReportHTML(selectedSam, false)
              : `<div class="p-6 rounded-xl border border-amber-200 bg-amber-50 text-center text-xs text-gray-700">संपूर्ण आर्थिक ऑडिट तपशील पाहण्यासाठी <strong>खजिनदार</strong> किंवा <strong>अध्यक्ष</strong> लॉगिन आवश्यक आहे.</div>`
            }
          </section>
        </div>
      `;
    }

    ensureMultiSammelanState(state);

    function mergeSingleSammelanDeep(remSam, locSam, delSet) {
      if (!remSam) return locSam;
      if (!locSam) return remSam;
      const remReg = remSam.registrations || {};
      const locReg = locSam.registrations || {};
      const remBud = remSam.budget || {};
      const locBud = locSam.budget || {};
      const remTs = Number(remSam.updatedAt) || 0;
      const locTs = Number(locSam.updatedAt) || 0;
      const newerMeta = remTs > locTs ? remSam : locSam;

      return {
        ...locSam,
        ...remSam,
        title: newerMeta.title || remSam.title || locSam.title,
        eventDate: newerMeta.eventDate || remSam.eventDate || locSam.eventDate,
        venue: newerMeta.venue || remSam.venue || locSam.venue,
        status: newerMeta.status || remSam.status || locSam.status,
        closedAt: newerMeta.closedAt || remSam.closedAt || locSam.closedAt || '',
        closedBy: newerMeta.closedBy || remSam.closedBy || locSam.closedBy || '',
        finalAuditSnapshot: newerMeta.finalAuditSnapshot || remSam.finalAuditSnapshot || locSam.finalAuditSnapshot || null,
        registrations: {
          vargani: mergeById(remReg.vargani, locReg.vargani, delSet),
          donations: mergeById(remReg.donations, locReg.donations, delSet),
          students: mergeById(remReg.students, locReg.students, delSet),
          cultural: mergeById(remReg.cultural, locReg.cultural, delSet),
          sweetDonors: mergeById(remReg.sweetDonors, locReg.sweetDonors, delSet),
          seniorCitizens: mergeById(remReg.seniorCitizens, locReg.seniorCitizens, delSet)
        },
        karyakartaDeposits: mergeById(remSam.karyakartaDeposits, locSam.karyakartaDeposits, delSet),
        tasks: mergeById(remSam.tasks, locSam.tasks, delSet),
        runSheet: mergeById(remSam.runSheet, locSam.runSheet, delSet),
        budget: {
          ...locBud,
          ...remBud,
          previousYearBalance: (remTs > locTs && remBud.previousYearBalance !== undefined) ? remBud.previousYearBalance : (locBud.previousYearBalance ?? remBud.previousYearBalance ?? 0),
          otherDonations: (remTs > locTs && remBud.otherDonations !== undefined) ? remBud.otherDonations : (locBud.otherDonations ?? remBud.otherDonations ?? 0),
          expenses: mergeById(remBud.expenses, locBud.expenses, delSet)
        },
        postEventReview: { ...(remSam.postEventReview || {}), ...(locSam.postEventReview || {}) },
        updatedAt: Math.max(remTs, locTs)
      };
    }

    function mergeSammelansDeep(remoteSammelans, localSammelans, delSet) {
      const del = delSet || new Set();
      const map = new Map();
      (Array.isArray(remoteSammelans) ? remoteSammelans : []).forEach(s => {
        if (s && s.id && !del.has(s.id)) map.set(s.id, s);
      });
      (Array.isArray(localSammelans) ? localSammelans : []).forEach(s => {
        if (s && s.id && !del.has(s.id)) {
          if (map.has(s.id)) {
            map.set(s.id, mergeSingleSammelanDeep(map.get(s.id), s, del));
          } else {
            map.set(s.id, s);
          }
        }
      });
      return Array.from(map.values());
    }

    const _origApplyMergedDriveState = applyMergedDriveState;
    applyMergedDriveState = function(remoteData) {
      if (!remoteData || typeof remoteData !== 'object') return;
      ensureMultiSammelanState(state);
      const delSet = getDeletedSet(remoteData.deletedIds);

      const locActiveId = state.activeSammelanId;
      const locActiveSam = (state.sammelans || []).find(s => s.id === locActiveId);

      // 1. Merge root-level fields first
      _origApplyMergedDriveState(remoteData);

      // 2. Deep-merge all sammelans so nested arrays never overwrite root-merged records
      const remSammelans = Array.isArray(remoteData.sammelans) ? remoteData.sammelans : [];
      state.sammelans = mergeSammelansDeep(remSammelans, state.sammelans, delSet);

      const activeSam = state.sammelans.find(s => s.id === state.activeSammelanId) || state.sammelans[0];
      if (activeSam) {
        const remActiveSam = remSammelans.find(s => s.id === activeSam.id);
        const remSubReg = (remActiveSam && remActiveSam.registrations) || {};
        activeSam.registrations = {
          vargani: mergeById(remSubReg.vargani, state.registrations.vargani, delSet),
          donations: mergeById(remSubReg.donations, state.registrations.donations, delSet),
          students: mergeById(remSubReg.students, state.registrations.students, delSet),
          cultural: mergeById(remSubReg.cultural, state.registrations.cultural, delSet),
          sweetDonors: mergeById(remSubReg.sweetDonors, state.registrations.sweetDonors, delSet),
          seniorCitizens: mergeById(remSubReg.seniorCitizens, state.registrations.seniorCitizens, delSet)
        };
        const remSubBud = (remActiveSam && remActiveSam.budget) || {};
        activeSam.budget = {
          ...(state.budget || {}),
          expenses: mergeById(remSubBud.expenses, (state.budget && state.budget.expenses) || [], delSet)
        };
        activeSam.karyakartaDeposits = mergeById(remActiveSam && remActiveSam.karyakartaDeposits, state.karyakartaDeposits, delSet);
        activeSam.tasks = mergeById(remActiveSam && remActiveSam.tasks, state.tasks, delSet);
        activeSam.runSheet = mergeById(remActiveSam && remActiveSam.runSheet, state.runSheet, delSet);
        if (locActiveSam && remActiveSam) {
          const rTs = Number(remActiveSam.updatedAt) || 0;
          const lTs = Number(locActiveSam.updatedAt) || 0;
          if (rTs > lTs) {
            activeSam.status = remActiveSam.status || activeSam.status;
            activeSam.closedAt = remActiveSam.closedAt || activeSam.closedAt;
            activeSam.closedBy = remActiveSam.closedBy || activeSam.closedBy;
          }
        }
      }

      if (Array.isArray(remoteData.auditLogs)) {
        state.auditLogs = mergeById(remoteData.auditLogs, state.auditLogs || [], delSet)
          .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
      }
      if (remoteData.trustDetails) {
        const localTd = state.trustDetails || {};
        const remoteTd = remoteData.trustDetails || {};
        const localTs = Number(localTd.updatedAt) || 0;
        const remoteTs = Number(remoteTd.updatedAt) || 0;
        if (remoteTs >= localTs) {
          state.trustDetails = { ...localTd, ...remoteTd };
        }
      }

      const latestFee = getNewMemberFeeAmount();
      if (Array.isArray(state.memberAccounts)) {
        state.memberAccounts.forEach(m => {
          if (m && (m.status === 'payment_pending' || m.feeStatus === 'unpaid' || (m.feeStatus === 'exempt' && m.memberType === 'new'))) {
            m.feeAmount = latestFee;
          }
        });
      }
      ensureMultiSammelanState(state);
      syncActiveSammelanBrandingUI();
      try { syncLiveFeeFormFromTrust(); } catch (_) {}
    };

    const _origRenderAll = renderAll;
    renderAll = function() {
      ensureMultiSammelanState(state);
      syncActiveSammelanBrandingUI();
      _origRenderAll();
    };


    // =========================================================================
    // ============== PROFESSIONAL REGISTERED TRUST SUITE (v8) =================
    // =========================================================================
    let page6SubTab = 'sammelans'; // 'sammelans' | 'fy' | 'bankcash' | 'assets' | 'mom' | 'compliance'
    let selectedFY = '2026-27';

    function getDefaultComplianceReminders() {
      return [
        { id: 'CMP_1', title: 'वार्षिक CA ऑडिट व फॉर्म 10B / 10BB (Annual Statutory Audit)', authority: 'Chartered Accountant / Income Tax', dueDate: '30 सप्टेंबर (दरवर्षी)', status: 'बाकी', notes: 'सर्व संमेलन व सामान्य ट्रस्ट पावत्या, व्हाउचर, बँक स्टेटमेंट तयार ठेवणे' },
        { id: 'CMP_2', title: 'आयकर रिटर्न भरणे (ITR-7 Filing)', authority: 'Income Tax Department', dueDate: '31 ऑक्टोबर (दरवर्षी)', status: 'बाकी', notes: 'ऑडिट अहवालानंतर ITR-7 फाईल करणे' },
        { id: 'CMP_3', title: 'चॅरिटी कमिशनर वार्षिक हिशेब सादर करणे (Schedule VIII / IX)', authority: 'Charity Commissioner, Ahmedabad (Gujarat)', dueDate: '30 सप्टेंबर (दरवर्षी)', status: 'बाकी', notes: 'GUJ/23664/AHMEDABAD नोंदणीनुसार ऑडिटेड हिशेब जमा करणे' },
        { id: 'CMP_4', title: 'वार्षिक सर्वसाधारण सभा (AGM) व इतिवृत्त (Minutes)', authority: 'Trustees & Members', dueDate: 'दरवर्षी (संमेलनानंतर / मार्चपूर्वी)', status: 'बाकी', notes: 'वार्षिक हिशेब मंजुरी व पुढील वर्षाचे नियोजन ठराव' },
        { id: 'CMP_5', title: 'पदाधिकारी बदल अहवाल (Change Report — असल्यास)', authority: 'Deputy Charity Commissioner, Ahmedabad', dueDate: 'बदल झाल्यापासून ९० दिवसांत', status: 'बाकी', notes: 'कमिटी/ट्रस्टी बदलल्यास ठरावासह Change Report सादर करणे' },
        { id: 'CMP_6', title: '12A / 80G नोंदणी व नूतनीकरण / Form 10BD-10BE', authority: 'Income Tax Portal', dueDate: '31 मे (Form 10BD असल्यास)', status: 'बाकी', notes: '80G मंजूर झाल्यावर देणगीदार यादी Form 10BD अपलोड करणे' }
      ];
    }

    function ensureTrustProState(targetState) {
      if (!targetState || typeof targetState !== 'object') return;
      if (!Array.isArray(targetState.trustGeneralTx)) targetState.trustGeneralTx = [];
      if (!Array.isArray(targetState.bankCashLedger)) targetState.bankCashLedger = [];
      if (!targetState.trustBankConfig || typeof targetState.trustBankConfig !== 'object') {
        targetState.trustBankConfig = { openingBank: 0, openingCash: 0, bankName: '' };
      }
      if (!Array.isArray(targetState.trustAssets)) targetState.trustAssets = [];

    function getDefaultSeededMOM() {
      return [
        {
          id: 'MOM_2026_27_06_12_26',
          resolutionNo: 'MOM/2026-27 / 06-12-26',
          meetingType: 'साधारण सभा / कार्यकारिणी सभा (General / Committee Meeting)',
          date: '2026-12-06',
          timeText: 'वेळः रविवार, संध्याकाळी ५:०० वाजता',
          venue: 'श्री गणपती मंदिर, मेघाणी नगर, अहमदाबाद',
          chairperson: 'श्री रविकांत गावडे',
          attendees: '१. रविकांत गावडे, २. सुधीर पेडणेकर, ३. हेमंत राणे, ४. कृणाल परब, ५. प्रणय हिंडलेकर, ६. रुपेश राऊळ, ७. सुरज सावंत, ८. मनीष खानोलकर, ९. अमित दाभोलकर, १०. देवेन्द्र कोरगावकर, ११. राम दळवी, १२. दिगंबर बुधावलेकर, १३. दत्ताराम परब, १४. हेतल जोशी, १५. धिरेंद्र आरेकर (एकूण उपस्थितीः 15 सदस्य)',
          absentNote: 'नोंदवहीप्रमाणे',
          condolenceTitle: '२. मागील मीटिंग (१/३/२६) पासून शोक व श्रद्धांजली',
          condolenceIntro: 'मागील मीटिंग १/३/२६ रोजी झाली. त्या दिवसापासून ते आजपर्यंत समाजाचे निधन पावलेले सभासद व आप्तः',
          condolences: [
            'ग.भा. आरती राणे (कृष्णनगर)',
            'स्व. श्री लक्ष्मण परब (मेघाणी नगर)',
            'स्व. श्री कार्तिक परब यांच्या आई (कलापीनगर, अस्लाली)',
            'दिलीप तुकाराम राणे (सत्यम नगर, आंबामियम परब)',
            'प्रभाकर परब (वस्त्राल)',
            'ग.भा. प्रतिभा परशुराम परब (कृष्णनगर)',
            'चंद्रकांत गणपत तिळवे (बापूनगर)',
            'स्व. श्री केतन नाईक (ईदगाह)'
          ],
          agendaTopics: [
            {
              topicTitle: 'विषय 1: समाजासाठी व या वर्षाच्या कार्यक्रमासाठी पूर्ण झालेली कामे',
              details: '१) हॉल बुक झालेला आहे. २) पावती बुक प्रिंट झालेली आहे. ३) पावती बुक व्हॉट्सअॅपवर उपलब्ध / शेअर करणे. ४) जेवणाचा मेन्यू आणि जेवणाचे नक्की करणे. ५) समाजाचे रजिस्ट्रेशन झालेले आहे.',
              resolutionNo: 'ठराव क्र. ०१',
              resolutionText: '"पूर्ण झालेल्या कामांची नोंद घेऊन पुढील कार्यवाही त्वरित सुरू करण्याचा ठराव सर्वानुमते मंजूर करण्यात आला."',
              proposer: 'रविकांत गावडे',
              seconder: 'हेमंत राणे',
              status: 'सर्वानुमते मंजूर'
            },
            {
              topicTitle: 'विषय 2: जेवणाचा मेन्यू नक्की करणे',
              details: '१) भात, २) डाळ, ३) पुरी, ४) मिक्स भाजी, ५) गाजरचा हलवा, ६) रमकडा, ७) पाणी जग.',
              resolutionNo: 'ठराव क्र. ०२',
              resolutionText: '"ठरविलेला जेवणाचा मेन्यू सर्वानुमते मंजूर करण्यात आला."',
              proposer: 'सुधीर पेडणेकर',
              seconder: 'कृणाल परब',
              status: 'सर्वानुमते मंजूर'
            },
            {
              topicTitle: 'विषय 3: कार्यक्रमासाठी स्पॉन्सर (Sponsors) नोंद',
              details: '१) श्री बाबाजी परब : शालेय विद्यार्थ्यांसाठी. २) श्री कल्पना लाड : सांस्कृतिक कार्यक्रमासाठी.',
              resolutionNo: 'ठराव क्र. ०३',
              resolutionText: '"स्पॉन्सरशिपचे सहकार्य स्वीकारून संबंधित विभागासाठी विनियोग करण्याचा ठराव मंजूर करण्यात आला."',
              proposer: 'मनीष खानोलकर',
              seconder: 'हेतल जोशी',
              status: 'सर्वानुमते मंजूर'
            }
          ],
          workItems: [
            { task: 'पावती बुक आणि समाजाची दर्शिका कार्यकर्त्यांना देऊन, नंतर वर्गणी करून झाल्यावर कार्यकर्त्यांकडून परत घेऊन हिशेब करण्याची जबाबदारी', responsible: '१) सुधीर पेडणेकर, २) कृणाल परब, ३) धिरेंद्र आरेकर', dueDate: '', status: 'सुरू आहे' },
            { task: 'समाजाची दर्शिका आणि पावती बुक प्रिंट करणे, त्यात जे काही बदल (change) करायचे आहेत वगैरे काम', responsible: '१) प्रणय हिंडलेकर, २) राम दळवी, ३) सुरज सावंत', dueDate: '', status: 'सुरू आहे' },
            { task: 'जेवणाचा संपूर्ण कार्यभार म्हणजे मेन्यू, वेळ वगैरे काम', responsible: '१) कृणाल परब, २) हेमंत राणे', dueDate: '', status: 'सुरू आहे' },
            { task: 'हळदी कुंकू कार्यक्रमाचा पूर्ण कार्यभार', responsible: '१) हेतल जोशी, २) मिलन दळवी, ३) मनीषा सावंत वगैरे', dueDate: '', status: 'सुरू आहे' },
            { task: 'हॉलवर लागणारे फुलहार पाहणे', responsible: '१) सतीश परब', dueDate: '', status: 'बाकी' },
            { task: 'सांस्कृतिक कार्यक्रमात भाग घेणाऱ्यांचे लिस्ट बनवणे वगैरे काम', responsible: '१) रुपेश राऊळ', dueDate: '', status: 'बाकी' },
            { task: 'शालेय विद्यार्थ्यांचे मार्कशीट जमा करण्याचे काम', responsible: '१) मनीष खानोलकर, २) कृणाल परब, ३) अमित दाभोलकर', dueDate: '', status: 'बाकी' },
            { task: 'वर्गणी जमा करणे महत्त्वाचे काम सर्व कार्यकर्त्यांनी स्वतःची जबाबदारी समजून पूर्ण करणे', responsible: 'सर्व कार्यकर्ते', dueDate: '', status: 'सुरू आहे' }
          ],
          closingNote: 'अध्यक्षांच्या परवानगीने आभार प्रदर्शन करून सभा समाप्त झाल्याचे जाहीर करण्यात आले.',
          signSecretary: 'श्री हेमंत राणे',
          signTreasurer: 'श्री सुधीर पेडणेकर',
          signPresident: 'श्री संतोष विश्वास गावडे',
          title: 'साधारण सभा / कार्यकारिणी सभा इतिवृत्त व ठराव (०६/१२/२०२६)',
          details: 'पूर्ण झालेली कामे, जेवणाचा मेन्यू, स्पॉन्सर नोंद ठराव क्र. ०१ ते ०३ आणि ८ कामांचे वाटप मंजूर.',
          status: 'सर्वानुमते मंजूर (Approved)',
          createdAt: 1765035000000,
          updatedAt: 1765035000000
        }
      ];
    }

      if (!Array.isArray(targetState.meetingMinutes)) {
        targetState.meetingMinutes = getDefaultSeededMOM();
      } else {
        const delSet = getDeletedSet(targetState.deletedIds);
        if (!delSet.has('MOM_2026_27_06_12_26') && !targetState.meetingMinutes.some(x => x.id === 'MOM_2026_27_06_12_26')) {
          targetState.meetingMinutes.push(...getDefaultSeededMOM());
        }
      }
      if (!Array.isArray(targetState.complianceReminders) || targetState.complianceReminders.length === 0) {
        targetState.complianceReminders = getDefaultComplianceReminders();
      }
    }

    ensureTrustProState(state);

    // Hook into Drive sync & renderAll
    const _v7ApplyMergedDriveState = applyMergedDriveState;
    applyMergedDriveState = function(remoteData) {
      if (remoteData && typeof remoteData === 'object') {
        ensureTrustProState(state);
        const delSet = getDeletedSet(remoteData.deletedIds);
        if (Array.isArray(remoteData.trustGeneralTx)) state.trustGeneralTx = mergeById(remoteData.trustGeneralTx, state.trustGeneralTx, delSet);
        if (Array.isArray(remoteData.bankCashLedger)) state.bankCashLedger = mergeById(remoteData.bankCashLedger, state.bankCashLedger, delSet);
        if (remoteData.trustBankConfig) state.trustBankConfig = { ...state.trustBankConfig, ...remoteData.trustBankConfig };
        if (Array.isArray(remoteData.trustAssets)) state.trustAssets = mergeById(remoteData.trustAssets, state.trustAssets, delSet);
        if (Array.isArray(remoteData.meetingMinutes)) state.meetingMinutes = mergeById(remoteData.meetingMinutes, state.meetingMinutes, delSet);
        if (Array.isArray(remoteData.complianceReminders) && remoteData.complianceReminders.length) {
          state.complianceReminders = mergeById(remoteData.complianceReminders, state.complianceReminders, delSet);
        }
      }
      _v7ApplyMergedDriveState(remoteData);
      ensureTrustProState(state);
    };

    // ==================== GENERIC PRO DOCUMENT MODAL (VOUCHER / 80G / THARAV) ====================
    function openProDocModal(title, innerHtml, pngFileName) {
      document.getElementById('pro-doc-modal-title').textContent = title;
      document.getElementById('pro-doc-modal-body').innerHTML = innerHtml;
      document.getElementById('pro-doc-print-btn').onclick = () => {
        printMode = 'pro_doc';
        document.getElementById('print-report-container').innerHTML = `<div class="max-w-2xl mx-auto mt-2">${innerHtml}</div>`;
        setTimeout(() => window.print(), 80);
      };
      document.getElementById('pro-doc-png-btn').onclick = async () => {
        try {
          showToast('इमेज तयार होत आहे...');
          const blob = await renderHtmlToBlob(innerHtml, 680);
          triggerBlobDownload(blob, `${pngFileName || 'Trust_Document'}.png`);
          showToast('✔ इमेज (PNG) डाउनलोड झाली');
        } catch (err) {
          showToast('इमेज तयार करताना अडचण आली', true);
        }
      };
      const modal = document.getElementById('pro-doc-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function closeProDocModal() {
      const modal = document.getElementById('pro-doc-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    // ==================== 1. EXPENSE BILL PHOTO UPLOAD & DIGITAL PAYMENT VOUCHER ====================
    function uploadExpenseBillImage(expenseId, inputEl, isGeneralTx = false) {
      const file = inputEl && inputEl.files && inputEl.files[0];
      if (!file) return;
      if (file.size > 3 * 1024 * 1024) {
        showToast('कृपया ३ MB पेक्षा लहान बिल फोटो अपलोड करा.', true);
        inputEl.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = function(e) {
        const dataUrl = e.target.result || '';
        if (isGeneralTx) {
          const tx = (state.trustGeneralTx || []).find(x => x.id === expenseId);
          if (!tx) return;
          tx.billImg = dataUrl;
          tx.updatedAt = Date.now();
          appendAuditLog('UPLOAD_BILL', 'GeneralTx', `सामान्य खर्च बिल अपलोड: ${tx.title}`);
        } else {
          const ex = (state.budget.expenses || []).find(x => x.id === expenseId);
          if (!ex) return;
          ex.billImg = dataUrl;
          ex.updatedAt = Date.now();
          appendAuditLog('UPLOAD_BILL', 'Expense', `संमेलन खर्च बिल अपलोड: ${ex.category}`);
        }
        saveState();
        renderAll();
        showToast('✔ खर्चाचे बिल सुरक्षितपणे जोडले गेले!');
      };
      reader.readAsDataURL(file);
    }

    function buildPaymentVoucherHTML(vData) {
      const td = state.trustDetails || {};
      const org = getOrgLeadership();
      return `
        <div class="border-2 border-navy rounded-xl p-5 bg-white text-gray-900 relative overflow-hidden">
          <div class="h-1.5 royal-bar -mx-5 -mt-5 mb-4"></div>
          <div class="flex items-center gap-3 border-b-2 border-gold/60 pb-3 mb-4">
            <img src="${OFFICIAL_LOGO_URL}" alt="लोगो" class="w-12 h-12 object-contain shrink-0" />
            <div class="flex-1">
              <div class="text-[10px] font-bold uppercase tracking-wider text-bhagwa-dark">OFFICIAL PAYMENT VOUCHER • अधिकृत खर्च व्हाउचर</div>
              <h2 class="text-base sm:text-lg font-bold text-navy">${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</h2>
              <div class="text-[10px] font-semibold text-gray-700">Trust Reg. No.: ${esc(td.regNo || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc(td.societyRegNo || 'F/23245/Ahmedabad')}${td.panNo ? ' | PAN: ' + esc(td.panNo) : ''}</div>
            </div>
            <div class="text-right text-xs">
              <div class="font-mono font-bold text-navy bg-navy-subtle px-2.5 py-1 rounded border border-navy/20">Voucher: ${esc(vData.voucherNo || 'AUTO')}</div>
              <div class="text-[11px] text-gray-600 mt-1">दिनांक: <strong>${esc(vData.date || new Date().toLocaleDateString('mr-IN'))}</strong></div>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3 text-xs mb-4 bg-gray-50 p-3 rounded-lg border border-gray-200">
            <div><span class="text-gray-500 block">पैसे प्राप्तकर्ते (Payee / Vendor):</span><strong class="text-sm text-gray-900">${esc(vData.vendor || '-')}</strong></div>
            <div><span class="text-gray-500 block">पेमेंट माध्यम (Payment Mode):</span><strong class="text-gray-900">${esc(vData.paymentMode || 'Cash')}</strong></div>
            <div><span class="text-gray-500 block">संमेलन / विभाग:</span><strong class="text-navy">${esc(vData.contextTitle || getActiveSammelan().title)}</strong></div>
            <div><span class="text-gray-500 block">स्थिती (Status):</span><strong class="text-emerald-800">${esc(vData.status || 'पूर्ण भरले')}</strong></div>
          </div>

          <table class="w-full text-xs border-collapse border border-gray-300 mb-4">
            <thead class="bg-gray-100">
              <tr>
                <th class="border border-gray-300 py-2 px-3 text-left">खर्चाचा तपशील (Expense Particulars)</th>
                <th class="border border-gray-300 py-2 px-3 text-right w-32">रक्कम (₹)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="border border-gray-300 py-2.5 px-3 font-semibold">${esc(vData.category || '-')}</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right font-bold text-navy">${formatINR(vData.amount || 0)}</td>
              </tr>
              ${Number(vData.advance) > 0 ? `
              <tr>
                <td class="border border-gray-300 py-2 px-3 text-gray-600">आगाऊ दिलेली रक्कम (Advance Paid)</td>
                <td class="border border-gray-300 py-2 px-3 text-right text-amber-800">${formatINR(vData.advance)}</td>
              </tr>` : ''}
              <tr class="bg-navy-subtle font-bold text-navy text-sm">
                <td class="border border-gray-300 py-2.5 px-3">एकूण व्हाउचर रक्कम (Total Paid / Payable)</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right">${formatINR(vData.amount || 0)}</td>
              </tr>
            </tbody>
          </table>

          ${vData.billImg ? `
          <div class="mb-4 p-2.5 rounded-lg border border-gray-200 bg-gray-50">
            <div class="text-[11px] font-bold text-navy mb-1.5">📎 संलग्न बिल / पावती प्रत (Attached Bill Proof):</div>
            <img src="${vData.billImg}" alt="Attached Bill" class="max-h-64 mx-auto rounded border border-gray-300 object-contain" />
          </div>` : `<div class="mb-4 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">टिप: या व्हाउचरला अद्याप बिल फोटो जोडलेला नाही. खर्च तक्त्यातील '📎 बिल' वर क्लिक करून बिल अपलोड करू शकता.</div>`}

          <div class="grid grid-cols-3 gap-4 pt-8 mt-4 border-t border-dashed border-gray-300 text-center text-xs">
            <div>
              <div class="h-6"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">खजिनदार / तयार करणारे</div>
              <div class="text-[10px] text-gray-500">${esc(org.treasurerName || '')}</div>
            </div>
            <div>
              <div class="h-6"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">अध्यक्ष / सेक्रेटरी मंजुरी</div>
              <div class="text-[10px] text-gray-500">${esc(org.presidentName || '')}</div>
            </div>
            <div>
              <div class="h-6"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">रक्कम घेणाऱ्याची स्वाक्षरी</div>
              <div class="text-[10px] text-gray-500">Receiver's Signature</div>
            </div>
          </div>
        </div>
      `;
    }

    function openExpenseVoucherModal(expenseId, isGeneralTx = false) {
      let vData = null;
      if (isGeneralTx) {
        const tx = (state.trustGeneralTx || []).find(x => x.id === expenseId);
        if (!tx) return;
        vData = {
          voucherNo: tx.refNo || `TR-VCH-${tx.id.slice(-4)}`,
          date: tx.date,
          vendor: tx.party || '-',
          paymentMode: tx.mode || 'Cash',
          contextTitle: `सामान्य ट्रस्ट खर्च (FY ${getFinancialYearFromDate(tx.date)})`,
          status: 'पूर्ण भरले',
          category: `${tx.category}: ${tx.title}`,
          amount: Number(tx.amount) || 0,
          advance: 0,
          billImg: tx.billImg || ''
        };
      } else {
        const ex = (state.budget.expenses || []).find(x => x.id === expenseId);
        if (!ex) return;
        const sam = getActiveSammelan();
        vData = {
          voucherNo: ex.voucherNo || `VCH-${sam.year}-${String(ex.id).slice(-3)}`,
          date: ex.billDate || new Date().toLocaleDateString('mr-IN'),
          vendor: ex.vendor || '-',
          paymentMode: ex.paymentMode || 'Cash',
          contextTitle: sam.title,
          status: ex.status || 'बाकी',
          category: ex.category,
          amount: Number(ex.actual) || Number(ex.estimated) || 0,
          advance: Number(ex.advance) || 0,
          billImg: ex.billImg || ''
        };
      }
      openProDocModal('🧾 अधिकृत पेमेंट व्हाउचर (Payment Voucher)', buildPaymentVoucherHTML(vData), `Voucher_${vData.voucherNo}`);
    }

    // ==================== 2. 80G CERTIFICATE & FORM 10BE EXPORT ====================
    function open80GCertificateModal(donationId) {
      const record = (state.registrations.donations || []).find(x => x.id === donationId);
      if (!record) return;
      const td = state.trustDetails || {};
      const sam = getActiveSammelan();
      const org = getOrgLeadership();

      const certHtml = `
        <div class="border-2 border-navy rounded-xl p-5 bg-white text-gray-900 relative overflow-hidden">
          <div class="h-1.5 royal-bar -mx-5 -mt-5 mb-4"></div>
          <div class="flex items-center gap-3 border-b-2 border-gold/60 pb-3 mb-4">
            <img src="${OFFICIAL_LOGO_URL}" alt="लोगो" class="w-14 h-14 object-contain shrink-0" />
            <div class="flex-1">
              <div class="text-[10px] font-bold uppercase tracking-wider text-bhagwa-dark">DONATION & SECTION 80G TAX EXEMPTION CERTIFICATE</div>
              <h2 class="text-lg font-bold text-navy">${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</h2>
              <div class="text-[11px] font-semibold text-gray-700">
                Trust Reg. No.: ${esc(td.regNo || 'GUJ/23664/AHMEDABAD')} • Society Reg. No.: ${esc(td.societyRegNo || 'F/23245/Ahmedabad')} (Dt. ${esc(td.societyRegDate || '30/10/2026')})
              </div>
              <div class="text-[11px] font-bold text-emerald-800 mt-0.5">
                Trust PAN: ${esc(td.panNo || 'अद्याप प्रविष्ट नाही')} • 12A / 80G Reg. No.: ${esc(td.cert80G || 'अद्याप प्रविष्ट नाही')}
              </div>
              ${td.officeAddress ? `<div class="text-[10px] text-gray-600">${esc(td.officeAddress)}</div>` : ''}
            </div>
          </div>

          <div class="flex justify-between text-xs bg-navy-subtle px-3 py-2 rounded-lg border border-navy/15 mb-4">
            <div>प्रमाणपत्र / पावती क्र.: <strong class="font-mono text-navy">${esc(record.receiptNo || '-')}</strong></div>
            <div>दिनांक: <strong>${esc(record.date || new Date().toLocaleDateString('mr-IN'))}</strong></div>
          </div>

          <div class="space-y-2.5 text-xs leading-relaxed mb-4">
            <p>प्रमाणित करण्यात येते की, खालील देणगीदाराकडून <strong>${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</strong> ला खालीलप्रमाणे स्वेच्छा देणगी प्राप्त झाली आहे:</p>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-lg bg-gray-50 border border-gray-200">
              <div><span class="text-gray-500 block">देणगीदाराचे नाव (Donor Name):</span><strong class="text-sm">${esc(record.name)}</strong></div>
              <div><span class="text-gray-500 block">देणगीदाराचा PAN क्र. (Donor PAN):</span><strong class="font-mono text-navy">${esc(record.donorPan || 'Not Provided')}</strong></div>
              <div><span class="text-gray-500 block">मोबाईल क्र.:</span><strong>${esc(record.mobile || '-')}</strong></div>
              <div><span class="text-gray-500 block">पेमेंट माध्यम व स्थिती:</span><strong>${esc(record.mode)} — ${record.status === 'Paid' ? 'प्राप्त (Paid)' : 'बाकी (Pending)'}</strong></div>
              <div class="sm:col-span-2"><span class="text-gray-500 block">पत्ता (Donor Address):</span><strong>${esc(record.donorAddress || '-')}</strong></div>
              <div class="sm:col-span-2"><span class="text-gray-500 block">देणगीचा हेतू व संमेलन:</span><strong>${esc(record.purpose)} (${esc(sam.title)})</strong></div>
            </div>
            <div class="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between">
              <span class="font-bold text-emerald-900">प्राप्त देणगी रक्कम (Donation Amount):</span>
              <span class="text-lg font-bold text-emerald-900">${formatINR(record.amount)}</span>
            </div>
            <p class="text-[11px] text-gray-600 italic">
              * आयकर कायदा कलम 80G अंतर्गत कर सवलत ही ट्रस्टच्या वैध 80G नोंदणी व Form 10BE (Income Tax Portal) च्या अधीन राहील.
            </p>
          </div>

          <div class="flex items-end justify-between pt-6 mt-4 border-t border-dashed border-gray-300 text-xs">
            <div>
              <div class="text-[11px] text-gray-500">स्वीकारणारे: <strong>${esc(record.receiverName || '-')}</strong></div>
            </div>
            <div class="text-right">
              <div class="h-6"></div>
              <div class="border-t border-gray-400 pt-1 font-bold text-navy">अधिकृत स्वाक्षरी (अध्यक्ष / खजिनदार)</div>
              <div class="text-[10px] text-gray-500">${esc(org.presidentName || '')} / ${esc(org.treasurerName || '')}</div>
            </div>
          </div>
        </div>
      `;
      openProDocModal('📜 80G देणगी प्रमाणपत्र (80G Certificate)', certHtml, `80G_Cert_${record.receiptNo || 'DON'}`);
    }

    function exportForm10BECSV(fyStr = 'ALL') {
      ensureMultiSammelanState(state);
      const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = [
        ['Form 10BD / 10BE Donor Data Export', (state.trustDetails && state.trustDetails.trustNameEnglish) || 'Sindhudurg Mitra Mandal Trust', 'FY: ' + fyStr],
        ['Receipt No', 'Date', 'Financial Year', 'Sammelan / Source', 'Donor Name', 'Donor PAN', 'Donor Address', 'Mobile', 'Donation Type / Purpose', 'Mode', 'Amount (INR)']
      ];
      (state.sammelans || []).forEach(sam => {
        ((sam.registrations && sam.registrations.donations) || []).filter(d => d.status === 'Paid').forEach(d => {
          const fy = getFinancialYearFromDate(d.isoDate || d.date, sam.year);
          if (fyStr !== 'ALL' && fy !== fyStr) return;
          rows.push([d.receiptNo || '', d.date || '', fy, sam.title, d.name || '', d.donorPan || '', d.donorAddress || '', d.mobile || '', d.purpose || '', d.mode || '', Number(d.amount) || 0]);
        });
      });
      (state.trustGeneralTx || []).filter(t => t.type === 'income' && String(t.category || '').includes('देणगी')).forEach(t => {
        const fy = getFinancialYearFromDate(t.date);
        if (fyStr !== 'ALL' && fy !== fyStr) return;
        rows.push([t.refNo || '', t.date || '', fy, 'सामान्य ट्रस्ट देणगी', t.party || '', t.pan || '', t.address || '', '', t.title || '', t.mode || '', Number(t.amount) || 0]);
      });
      const csvContent = '\uFEFF' + rows.map(r => r.map(csvEsc).join(',')).join('\n');
      triggerBlobDownload(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }), `Form_10BE_Donors_${fyStr}.csv`);
      showToast('✔ Form 10BD / 10BE साठी देणगीदार CSV फाईल डाउनलोड झाली!');
    }

    // ==================== 3. FINANCIAL YEAR (FY) CONSOLIDATED REPORT ENGINE ====================
    function getFinancialYearFromDate(dateStr, fallbackYear = 2027) {
      let y = 0, m = 0;
      const s = String(dateStr || '').trim();
      const isoM = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (isoM) {
        y = parseInt(isoM[1], 10);
        m = parseInt(isoM[2], 10);
      } else {
        const dmy = s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
        if (dmy) {
          m = parseInt(dmy[2], 10);
          y = parseInt(dmy[3], 10);
        }
      }
      if (!y) {
        // Fallback: January sammelan of year Y falls in FY (Y-1)-Y
        const fyStart = (Number(fallbackYear) || 2027) - 1;
        return `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`;
      }
      const startYr = m >= 4 ? y : (y - 1);
      return `${startYr}-${String((startYr + 1) % 100).padStart(2, '0')}`;
    }

    function getAllAvailableFYs() {
      const set = new Set(['2026-27', '2027-28', '2028-29']);
      (state.sammelans || []).forEach(sam => {
        set.add(getFinancialYearFromDate(sam.eventDateISO, sam.year));
      });
      (state.trustGeneralTx || []).forEach(tx => {
        if (tx.date) set.add(getFinancialYearFromDate(tx.date));
      });
      return Array.from(set).sort().reverse();
    }

    function computeFYConsolidatedData(fy) {
      let samVargani = 0, samDonations = 0, samOther = 0, samExpenses = 0;
      let genIncome = 0, genExpenses = 0;
      const samBreakdown = [];

      (state.sammelans || []).forEach(sam => {
        const samFY = getFinancialYearFromDate(sam.eventDateISO, sam.year);
        if (fy !== 'ALL' && samFY !== fy) return;
        const m = computeSammelanMetrics(sam);
        samVargani += m.varganiPaid;
        samDonations += m.donationsPaid;
        samOther += m.otherDonations;
        samExpenses += m.totalActual;
        samBreakdown.push({ id: sam.id, title: sam.title, status: sam.status, income: m.currentYearIncome, expense: m.totalActual, net: m.currentYearIncome - m.totalActual });
      });

      const genList = (state.trustGeneralTx || []).filter(tx => fy === 'ALL' || getFinancialYearFromDate(tx.date) === fy);
      genList.forEach(tx => {
        const amt = Number(tx.amount) || 0;
        if (tx.type === 'income') genIncome += amt;
        else genExpenses += amt;
      });

      const totalIncome = samVargani + samDonations + samOther + genIncome;
      const totalExpense = samExpenses + genExpenses;
      const surplus = totalIncome - totalExpense;
      return { fy, samVargani, samDonations, samOther, samExpenses, genIncome, genExpenses, totalIncome, totalExpense, surplus, samBreakdown, genList };
    }

    function addTrustGeneralTx() {
      if (!isKhajindarOrAdmin()) { showToast('फक्त अध्यक्ष किंवा खजिनदार नोंद करू शकतात.', true); return; }
      const title = requireInput('gtx-title', 'व्यवहाराचा तपशील');
      if (!title) return;
      const amount = Math.max(0, Number(document.getElementById('gtx-amount')?.value) || 0);
      if (amount <= 0) { showToast('कृपया योग्य रक्कम टाका.', true); return; }

      const newTx = {
        id: uid('GTX'),
        type: document.getElementById('gtx-type')?.value || 'expense',
        category: document.getElementById('gtx-cat')?.value || 'कार्यालयीन खर्च',
        date: document.getElementById('gtx-date')?.value || new Date().toISOString().slice(0, 10),
        title,
        party: (document.getElementById('gtx-party')?.value || '').trim(),
        mode: document.getElementById('gtx-mode')?.value || 'Bank Transfer',
        refNo: (document.getElementById('gtx-ref')?.value || '').trim(),
        amount,
        billImg: '',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      ensureTrustProState(state);
      state.trustGeneralTx.unshift(newTx);
      appendAuditLog('CREATE', 'GeneralTx', `सामान्य ट्रस्ट व्यवहार (${newTx.type === 'income' ? 'जमा' : 'खर्च'}): ${title} — ${formatINR(amount)}`);
      saveState();
      renderAll();
      showToast('✔ सामान्य ट्रस्ट व्यवहार नोंदवला गेला');
    }

    function deleteTrustGeneralTx(id) {
      if (!isAdminRole()) { showToast('फक्त अध्यक्ष (Admin) व्यवहार हटवू शकतात.', true); return; }
      openConfirmModal('व्यवहार हटवायचा का?', 'हा सामान्य ट्रस्ट व्यवहार कायमचा काढायचा का?', () => {
        markDeleted(id);
        state.trustGeneralTx = (state.trustGeneralTx || []).filter(x => x.id !== id);
        appendAuditLog('DELETE', 'GeneralTx', `सामान्य ट्रस्ट व्यवहार हटवला: ${id}`);
        saveState();
        renderAll();
        showToast('व्यवहार हटवला गेला');
      });
    }

    function printFYConsolidatedReport(fy) {
      const data = computeFYConsolidatedData(fy);
      const td = state.trustDetails || {};
      const org = getOrgLeadership();
      const repHtml = `
        <div class="p-2 space-y-4 bg-white text-gray-900">
          <div class="border-b-2 border-navy pb-3 flex items-center gap-3">
            <img src="${OFFICIAL_LOGO_URL}" class="w-14 h-14 object-contain" />
            <div>
              <div class="text-[10px] font-bold uppercase text-bhagwa-dark">FINANCIAL YEAR CONSOLIDATED INCOME & EXPENDITURE STATEMENT</div>
              <h1 class="text-lg font-bold text-navy">${esc(td.trustNameEnglish || 'Sindhudurg Mitra Mandal Trust')}</h1>
              <div class="text-xs text-gray-700">Trust Reg. No.: ${esc(td.regNo || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc(td.societyRegNo || 'F/23245/Ahmedabad')}${td.panNo ? ' | PAN: ' + esc(td.panNo) : ''}</div>
              <div class="text-xs font-bold text-emerald-800 mt-0.5">आर्थिक वर्ष (Financial Year): ${fy === 'ALL' ? 'सर्व आर्थिक वर्षे एकत्रित' : 'FY ' + esc(fy) + ' (1 April – 31 March)'}</div>
            </div>
          </div>
          <table class="w-full text-xs border-collapse border border-gray-300">
            <thead class="bg-gray-100">
              <tr><th class="border border-gray-300 py-2 px-3 text-left">विभाग / तपशील (Head of Account)</th><th class="border border-gray-300 py-2 px-3 text-right">जमा (Income ₹)</th><th class="border border-gray-300 py-2 px-3 text-right">खर्च (Expenditure ₹)</th></tr>
            </thead>
            <tbody>
              <tr><td class="border border-gray-300 py-2 px-3">१. संमेलन वर्गणी संकलन (Sammelan Vargani)</td><td class="border border-gray-300 py-2 px-3 text-right">${formatINR(data.samVargani)}</td><td class="border border-gray-300 py-2 px-3 text-right">—</td></tr>
              <tr><td class="border border-gray-300 py-2 px-3">२. संमेलन देणगी व प्रायोजकत्व (Sammelan Donations & Other)</td><td class="border border-gray-300 py-2 px-3 text-right">${formatINR(data.samDonations + data.samOther)}</td><td class="border border-gray-300 py-2 px-3 text-right">—</td></tr>
              <tr><td class="border border-gray-300 py-2 px-3">३. सामान्य ट्रस्ट जमा (बँक व्याज, इतर देणग्या इ.)</td><td class="border border-gray-300 py-2 px-3 text-right">${formatINR(data.genIncome)}</td><td class="border border-gray-300 py-2 px-3 text-right">—</td></tr>
              <tr><td class="border border-gray-300 py-2 px-3">४. वार्षिक संमेलन प्रत्यक्ष खर्च (Sammelan Expenses)</td><td class="border border-gray-300 py-2 px-3 text-right">—</td><td class="border border-gray-300 py-2 px-3 text-right">${formatINR(data.samExpenses)}</td></tr>
              <tr><td class="border border-gray-300 py-2 px-3">५. सामान्य ट्रस्ट / कार्यालयीन / ऑडिट खर्च (General Trust Expenses)</td><td class="border border-gray-300 py-2 px-3 text-right">—</td><td class="border border-gray-300 py-2 px-3 text-right">${formatINR(data.genExpenses)}</td></tr>
              <tr class="bg-navy-subtle font-bold text-navy text-sm">
                <td class="border border-gray-300 py-2.5 px-3">एकूण बेरीज (Grand Total)</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right">${formatINR(data.totalIncome)}</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right">${formatINR(data.totalExpense)}</td>
              </tr>
              <tr class="bg-emerald-50 font-bold text-sm">
                <td colspan="2" class="border border-gray-300 py-2.5 px-3 text-right">${data.surplus >= 0 ? 'निव्वळ शिल्लक (Net Surplus):' : 'निव्वळ तूट (Net Deficit):'}</td>
                <td class="border border-gray-300 py-2.5 px-3 text-right ${data.surplus >= 0 ? 'text-emerald-800' : 'text-red-700'}">${formatINR(data.surplus)}</td>
              </tr>
            </tbody>
          </table>
          <div class="grid grid-cols-4 gap-4 pt-10 text-center text-xs">
            <div><div class="border-t border-gray-400 pt-1 font-bold">खजिनदार</div><div class="text-[10px]">${esc(org.treasurerName || '')}</div></div>
            <div><div class="border-t border-gray-400 pt-1 font-bold">सेक्रेटरी</div><div class="text-[10px]">${esc(org.secretaryName || '')}</div></div>
            <div><div class="border-t border-gray-400 pt-1 font-bold">अध्यक्ष</div><div class="text-[10px]">${esc(org.presidentName || '')}</div></div>
            <div><div class="border-t border-gray-400 pt-1 font-bold">लेखापरीक्षक (CA)</div><div class="text-[10px]">शिक्का व स्वाक्षरी</div></div>
          </div>
        </div>
      `;
      printMode = 'pro_doc';
      document.getElementById('print-report-container').innerHTML = repHtml;
      setTimeout(() => window.print(), 80);
    }

    // ==================== 4. BANK VS. CASH-IN-HAND RECONCILIATION ====================
    function computeBankVsCashSummary() {
      ensureTrustProState(state);
      const cfg = state.trustBankConfig || { openingBank: 0, openingCash: 0 };
      let bankIncome = 0, cashIncome = 0, bankExpense = 0, cashExpense = 0;

      (state.sammelans || []).forEach(sam => {
        const reg = sam.registrations || {};
        (reg.vargani || []).filter(v => v.status === 'Paid').forEach(v => {
          const a = getVarganiParts(v).totalAmt;
          if (String(v.mode || 'Cash').toLowerCase() === 'cash') cashIncome += a;
          else bankIncome += a;
        });
        (reg.donations || []).filter(d => d.status === 'Paid').forEach(d => {
          const a = Number(d.amount) || 0;
          if (String(d.mode || 'Cash').toLowerCase() === 'cash') cashIncome += a;
          else bankIncome += a;
        });
        ((sam.budget && sam.budget.expenses) || []).forEach(e => {
          const a = Number(e.actual) || 0;
          if (a <= 0) return;
          if (String(e.paymentMode || 'Cash').toLowerCase() === 'cash') cashExpense += a;
          else bankExpense += a;
        });
      });

      (state.trustGeneralTx || []).forEach(tx => {
        const a = Number(tx.amount) || 0;
        const isCash = String(tx.mode || 'Cash').toLowerCase() === 'cash';
        if (tx.type === 'income') {
          if (isCash) cashIncome += a; else bankIncome += a;
        } else {
          if (isCash) cashExpense += a; else bankExpense += a;
        }
      });

      let cashDepositedToBank = 0, cashWithdrawnFromBank = 0, bankInterest = 0, bankCharges = 0;
      (state.bankCashLedger || []).forEach(entry => {
        const a = Number(entry.amount) || 0;
        if (entry.entryType === 'deposit_to_bank') cashDepositedToBank += a;
        else if (entry.entryType === 'withdraw_to_cash') cashWithdrawnFromBank += a;
        else if (entry.entryType === 'bank_interest') bankInterest += a;
        else if (entry.entryType === 'bank_charges') bankCharges += a;
      });

      const openingBank = Number(cfg.openingBank) || 0;
      const openingCash = Number(cfg.openingCash) || 0;
      const currentBankBalance = openingBank + bankIncome + cashDepositedToBank + bankInterest - bankExpense - cashWithdrawnFromBank - bankCharges;
      const currentCashBalance = openingCash + cashIncome + cashWithdrawnFromBank - cashExpense - cashDepositedToBank;

      return {
        openingBank, openingCash, bankIncome, cashIncome, bankExpense, cashExpense,
        cashDepositedToBank, cashWithdrawnFromBank, bankInterest, bankCharges,
        currentBankBalance, currentCashBalance,
        totalLiquidFunds: currentBankBalance + currentCashBalance
      };
    }

    function updateTrustOpeningBalances() {
      if (!isKhajindarOrAdmin()) return;
      ensureTrustProState(state);
      state.trustBankConfig.openingBank = Number(document.getElementById('bc-open-bank')?.value) || 0;
      state.trustBankConfig.openingCash = Number(document.getElementById('bc-open-cash')?.value) || 0;
      appendAuditLog('UPDATE', 'BankCash', `आरंभिक शिल्लक अपडेट: बँक ${formatINR(state.trustBankConfig.openingBank)}, रोख ${formatINR(state.trustBankConfig.openingCash)}`);
      saveState();
      renderAll();
      showToast('✔ आरंभिक बँक व रोख शिल्लक सेव्ह झाली');
    }

    function addBankCashEntry() {
      if (!isKhajindarOrAdmin()) { showToast('फक्त अध्यक्ष किंवा खजिनदार नोंद करू शकतात.', true); return; }
      const amount = Math.max(0, Number(document.getElementById('bc-amount')?.value) || 0);
      if (amount <= 0) { showToast('कृपया योग्य रक्कम टाका.', true); return; }
      const entry = {
        id: uid('BCL'),
        entryType: document.getElementById('bc-type')?.value || 'deposit_to_bank',
        date: document.getElementById('bc-date')?.value || new Date().toISOString().slice(0, 10),
        amount,
        refNo: (document.getElementById('bc-ref')?.value || '').trim(),
        notes: (document.getElementById('bc-notes')?.value || '').trim(),
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      ensureTrustProState(state);
      state.bankCashLedger.unshift(entry);
      appendAuditLog('CREATE', 'BankCash', `बँक-रोकड व्यवहार (${entry.entryType}): ${formatINR(amount)}`);
      saveState();
      renderAll();
      showToast('✔ बँक / रोकड नोंद सेव्ह झाली');
    }

    function deleteBankCashEntry(id) {
      if (!isAdminRole()) { showToast('फक्त अध्यक्ष (Admin) नोंद हटवू शकतात.', true); return; }
      markDeleted(id);
      state.bankCashLedger = (state.bankCashLedger || []).filter(x => x.id !== id);
      appendAuditLog('DELETE', 'BankCash', `बँक-रोकड नोंद हटवली: ${id}`);
      saveState();
      renderAll();
      showToast('नोंद हटवली गेली');
    }

    // ==================== 5. TRUST ASSETS & INVENTORY REGISTER ====================
    function addTrustAsset() {
      if (!isKhajindarOrAdmin()) { showToast('फक्त अध्यक्ष किंवा खजिनदार मालमत्ता जोडू शकतात.', true); return; }
      const name = requireInput('ast-name', 'वस्तूचे नाव');
      if (!name) return;
      const item = {
        id: uid('AST'),
        name,
        category: document.getElementById('ast-cat')?.value || 'कार्यक्रम साहित्य',
        qty: Math.max(1, Number(document.getElementById('ast-qty')?.value) || 1),
        purchaseDate: document.getElementById('ast-date')?.value || new Date().toISOString().slice(0, 10),
        value: Math.max(0, Number(document.getElementById('ast-val')?.value) || 0),
        custodian: (document.getElementById('ast-cust')?.value || '').trim(),
        location: (document.getElementById('ast-loc')?.value || '').trim(),
        condition: document.getElementById('ast-cond')?.value || 'चांगली स्थिती',
        updatedAt: Date.now()
      };
      ensureTrustProState(state);
      state.trustAssets.unshift(item);
      appendAuditLog('CREATE', 'Assets', `मालमत्ता जोडली: ${name} (Qty: ${item.qty}, मूल्य: ${formatINR(item.value)})`);
      saveState();
      renderAll();
      showToast('✔ ट्रस्ट मालमत्ता नोंदवहीत जोडली गेली');
    }

    function deleteTrustAsset(id) {
      if (!isAdminRole()) { showToast('फक्त अध्यक्ष (Admin) मालमत्ता हटवू शकतात.', true); return; }
      markDeleted(id);
      state.trustAssets = (state.trustAssets || []).filter(x => x.id !== id);
      appendAuditLog('DELETE', 'Assets', `मालमत्ता नोंद हटवली: ${id}`);
      saveState();
      renderAll();
      showToast('मालमत्ता नोंद हटवली');
    }

    // ==================== 6. MEETING MINUTES & THARAV NONDVAHI ====================
    let momFormDraft = {
      condolences: [''],
      topics: [
        { topicTitle: 'विषय 1: ', details: '', resolutionNo: 'ठराव क्र. ०१', resolutionText: '', proposer: '', seconder: '', status: 'सर्वानुमते मंजूर' }
      ],
      workItems: [
        { task: '', responsible: '', dueDate: '', status: 'सुरू आहे' }
      ],
      editingId: null
    };

    function syncMomDraftFromDOM() {
      const condInputs = document.querySelectorAll('.mom-cond-input');
      if (condInputs.length) {
        momFormDraft.condolences = Array.from(condInputs).map(el => el.value);
      }
      const topicCards = document.querySelectorAll('.mom-topic-card');
      if (topicCards.length) {
        momFormDraft.topics = Array.from(topicCards).map(card => ({
          topicTitle: card.querySelector('.mom-t-title')?.value || '',
          details: card.querySelector('.mom-t-details')?.value || '',
          resolutionNo: card.querySelector('.mom-t-resno')?.value || '',
          resolutionText: card.querySelector('.mom-t-restext')?.value || '',
          proposer: card.querySelector('.mom-t-proposer')?.value || '',
          seconder: card.querySelector('.mom-t-seconder')?.value || '',
          status: card.querySelector('.mom-t-status')?.value || 'सर्वानुमते मंजूर'
        }));
      }
      const workRows = document.querySelectorAll('.mom-work-row');
      if (workRows.length) {
        momFormDraft.workItems = Array.from(workRows).map(row => ({
          task: row.querySelector('.mom-w-task')?.value || '',
          responsible: row.querySelector('.mom-w-resp')?.value || '',
          dueDate: row.querySelector('.mom-w-due')?.value || '',
          status: row.querySelector('.mom-w-status')?.value || 'सुरू आहे'
        }));
      }
    }

    function addMomCondolenceRow() {
      syncMomDraftFromDOM();
      momFormDraft.condolences.push('');
      renderAll();
    }

    function removeMomCondolenceRow(idx) {
      syncMomDraftFromDOM();
      momFormDraft.condolences.splice(idx, 1);
      if (!momFormDraft.condolences.length) momFormDraft.condolences.push('');
      renderAll();
    }

    function addMomTopicRow() {
      syncMomDraftFromDOM();
      const nextNum = String(momFormDraft.topics.length + 1).padStart(2, '0');
      const marathiDigits = nextNum.replace(/0/g,'०').replace(/1/g,'१').replace(/2/g,'२').replace(/3/g,'३').replace(/4/g,'४').replace(/5/g,'५').replace(/6/g,'६').replace(/7/g,'७').replace(/8/g,'८').replace(/9/g,'९');
      momFormDraft.topics.push({
        topicTitle: `विषय ${momFormDraft.topics.length + 1}: `,
        details: '',
        resolutionNo: `ठराव क्र. ${marathiDigits}`,
        resolutionText: '',
        proposer: '',
        seconder: '',
        status: 'सर्वानुमते मंजूर'
      });
      renderAll();
    }

    function removeMomTopicRow(idx) {
      syncMomDraftFromDOM();
      if (momFormDraft.topics.length <= 1) { showToast('किमान १ विषय / ठराव आवश्यक आहे.', true); return; }
      momFormDraft.topics.splice(idx, 1);
      renderAll();
    }

    function addMomWorkRow() {
      syncMomDraftFromDOM();
      momFormDraft.workItems.push({ task: '', responsible: '', dueDate: '', status: 'सुरू आहे' });
      renderAll();
    }

    function removeMomWorkRow(idx) {
      syncMomDraftFromDOM();
      if (momFormDraft.workItems.length <= 1) { showToast('किमान १ काम नोंद आवश्यक आहे.', true); return; }
      momFormDraft.workItems.splice(idx, 1);
      renderAll();
    }

    function resetMomFormDraft() {
      momFormDraft = {
        condolences: [''],
        topics: [
          { topicTitle: 'विषय 1: ', details: '', resolutionNo: 'ठराव क्र. ०१', resolutionText: '', proposer: '', seconder: '', status: 'सर्वानुमते मंजूर' }
        ],
        workItems: [
          { task: '', responsible: '', dueDate: '', status: 'सुरू आहे' }
        ],
        editingId: null
      };
    }

    function editMeetingMinute(id) {
      if (!isAdminRole()) { showToast('फक्त अध्यक्ष / Admin सभा इतिवृत्त (MOM) एडिट करू शकतात.', true); return; }
      const mom = (state.meetingMinutes || []).find(x => x.id === id);
      if (!mom) return;
      momFormDraft = {
        editingId: mom.id,
        condolences: Array.isArray(mom.condolences) && mom.condolences.length ? [...mom.condolences] : [''],
        topics: Array.isArray(mom.agendaTopics) && mom.agendaTopics.length
          ? mom.agendaTopics.map(t => ({ ...t }))
          : [{ topicTitle: mom.title || 'विषय 1: ', details: mom.details || '', resolutionNo: 'ठराव क्र. ०१', resolutionText: mom.details || '', proposer: '', seconder: '', status: mom.status || 'सर्वानुमते मंजूर' }],
        workItems: Array.isArray(mom.workItems) && mom.workItems.length
          ? mom.workItems.map(w => ({ ...w }))
          : [{ task: '', responsible: '', dueDate: '', status: 'सुरू आहे' }]
      };
      renderAll();
      setTimeout(() => {
        if (document.getElementById('mom-type')) document.getElementById('mom-type').value = mom.meetingType || 'साधारण सभा / कार्यकारिणी सभा (General / Committee Meeting)';
        if (document.getElementById('mom-resno')) document.getElementById('mom-resno').value = mom.resolutionNo || '';
        if (document.getElementById('mom-date')) document.getElementById('mom-date').value = mom.date || '';
        if (document.getElementById('mom-time')) document.getElementById('mom-time').value = mom.timeText || '';
        if (document.getElementById('mom-venue')) document.getElementById('mom-venue').value = mom.venue || '';
        if (document.getElementById('mom-chairperson')) document.getElementById('mom-chairperson').value = mom.chairperson || '';
        if (document.getElementById('mom-attendees')) document.getElementById('mom-attendees').value = mom.attendees || '';
        if (document.getElementById('mom-absent')) document.getElementById('mom-absent').value = mom.absentNote || 'नोंदवहीप्रमाणे';
        if (document.getElementById('mom-cond-title')) document.getElementById('mom-cond-title').value = mom.condolenceTitle || '२. मागील मीटिंग पासून शोक व श्रद्धांजली';
        if (document.getElementById('mom-cond-intro')) document.getElementById('mom-cond-intro').value = mom.condolenceIntro || '';
        if (document.getElementById('mom-closing')) document.getElementById('mom-closing').value = mom.closingNote || 'अध्यक्षांच्या परवानगीने आभार प्रदर्शन करून सभा समाप्त झाल्याचे जाहीर करण्यात आले.';
        if (document.getElementById('mom-sign-sec')) document.getElementById('mom-sign-sec').value = mom.signSecretary || '';
        if (document.getElementById('mom-sign-treas')) document.getElementById('mom-sign-treas').value = mom.signTreasurer || '';
        if (document.getElementById('mom-sign-pres')) document.getElementById('mom-sign-pres').value = mom.signPresident || '';
        document.getElementById('mom-form-box')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
      showToast('MOM एडिट मोड सुरू झाला — बदल करून सेव्ह करा');
    }

    function addMeetingMinute() {
      if (!isAdminRole()) { showToast('फक्त अध्यक्ष / Admin सभा इतिवृत्त (MOM) जोडू किंवा एडिट करू शकतात.', true); return; }
      syncMomDraftFromDOM();
      const org = getOrgLeadership();
      const dateVal = document.getElementById('mom-date')?.value || new Date().toISOString().slice(0, 10);
      const ddMMyy = dateVal.includes('-') ? `${dateVal.slice(8,10)}-${dateVal.slice(5,7)}-${dateVal.slice(2,4)}` : dateVal;
      const venue = requireInput('mom-venue', 'सभेचे ठिकाण');
      if (!venue) return;
      const attendees = requireInput('mom-attendees', 'उपस्थित कार्यकारिणी मंडळी व कार्यकर्ते');
      if (!attendees) return;

      const cleanCondolences = momFormDraft.condolences.map(s => s.trim()).filter(Boolean);
      const cleanTopics = momFormDraft.topics
        .map(t => ({
          topicTitle: (t.topicTitle || '').trim(),
          details: (t.details || '').trim(),
          resolutionNo: (t.resolutionNo || '').trim(),
          resolutionText: (t.resolutionText || '').trim(),
          proposer: (t.proposer || '').trim(),
          seconder: (t.seconder || '').trim(),
          status: (t.status || 'सर्वानुमते मंजूर').trim()
        }))
        .filter(t => t.topicTitle || t.details || t.resolutionText);

      if (!cleanTopics.length) {
        showToast('किमान १ विषय व ठराव भरणे आवश्यक आहे.', true);
        return;
      }

      const cleanWorkItems = momFormDraft.workItems
        .map(w => ({
          task: (w.task || '').trim(),
          responsible: (w.responsible || '').trim(),
          dueDate: (w.dueDate || '').trim(),
          status: (w.status || 'सुरू आहे').trim()
        }))
        .filter(w => w.task || w.responsible);

      const resolutionNo = (document.getElementById('mom-resno')?.value || '').trim() || `MOM/2026-27 / ${ddMMyy}`;
      const meetingType = document.getElementById('mom-type')?.value || 'साधारण सभा / कार्यकारिणी सभा (General / Committee Meeting)';
      const timeText = (document.getElementById('mom-time')?.value || '').trim() || 'वेळः संध्याकाळी ५:०० वाजता';
      const chairperson = (document.getElementById('mom-chairperson')?.value || '').trim() || org.presidentName || '';
      const absentNote = (document.getElementById('mom-absent')?.value || '').trim() || 'नोंदवहीप्रमाणे';
      const condolenceTitle = (document.getElementById('mom-cond-title')?.value || '').trim() || '२. मागील मीटिंग पासून शोक व श्रद्धांजली';
      const condolenceIntro = (document.getElementById('mom-cond-intro')?.value || '').trim();
      const closingNote = (document.getElementById('mom-closing')?.value || '').trim() || 'अध्यक्षांच्या परवानगीने आभार प्रदर्शन करून सभा समाप्त झाल्याचे जाहीर करण्यात आले.';
      const signSecretary = (document.getElementById('mom-sign-sec')?.value || '').trim() || org.secretaryName || 'श्री हेमंत राणे';
      const signTreasurer = (document.getElementById('mom-sign-treas')?.value || '').trim() || org.treasurerName || 'श्री सुधीर पेडणेकर';
      const signPresident = (document.getElementById('mom-sign-pres')?.value || '').trim() || org.presidentName || 'श्री संतोष विश्वास गावडे';

      const summaryTitle = `${meetingType.split('(')[0].trim()} इतिवृत्त (${ddMMyy})`;
      const summaryDetails = cleanTopics.map(t => `${t.topicTitle} — ${t.resolutionNo}: ${t.resolutionText || t.details}`).join('\n');

      ensureTrustProState(state);
      const isEdit = Boolean(momFormDraft.editingId);
      const existing = isEdit ? state.meetingMinutes.find(x => x.id === momFormDraft.editingId) : null;

      const momObj = {
        id: isEdit && existing ? existing.id : uid('MOM'),
        resolutionNo,
        meetingType,
        date: dateVal,
        timeText,
        venue,
        chairperson,
        attendees,
        absentNote,
        condolenceTitle,
        condolenceIntro,
        condolences: cleanCondolences,
        agendaTopics: cleanTopics,
        workItems: cleanWorkItems,
        closingNote,
        signSecretary,
        signTreasurer,
        signPresident,
        title: summaryTitle,
        details: summaryDetails,
        status: 'सर्वानुमते मंजूर (Approved)',
        createdAt: existing ? existing.createdAt : Date.now(),
        updatedAt: Date.now()
      };

      if (isEdit && existing) {
        state.meetingMinutes = state.meetingMinutes.map(x => x.id === existing.id ? momObj : x);
        appendAuditLog('UPDATE', 'MOM', `सभा इतिवृत्त अपडेट केले (${momObj.resolutionNo})`);
      } else {
        state.meetingMinutes.unshift(momObj);
        appendAuditLog('CREATE', 'MOM', `नवीन सभा इतिवृत्त व ठराव नोंदवला (${momObj.resolutionNo})`);
      }

      resetMomFormDraft();
      saveState();
      renderAll();
      showToast(isEdit ? '✔ सभा इतिवृत्त अपडेट झाले' : '✔ अधिकृत सभा इतिवृत्त (MOM) सेव्ह झाले');
      openTharavPrintModal(momObj.id);
    }

    function deleteMeetingMinute(id) {
      if (!isAdminRole()) { showToast('फक्त अध्यक्ष (Admin) ठराव हटवू शकतात.', true); return; }
      markDeleted(id);
      state.meetingMinutes = (state.meetingMinutes || []).filter(x => x.id !== id);
      appendAuditLog('DELETE', 'MOM', `सभा इतिवृत्त हटवले: ${id}`);
      saveState();
      renderAll();
      showToast('सभा इतिवृत्त हटवले गेले');
    }

    function formatMomDisplayDate(dStr) {
      if (!dStr) return '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(dStr)) {
        const [y, m, d] = dStr.split('-');
        return `${d}/${m}/${y}`;
      }
      return dStr;
    }

    function openTharavPrintModal(id) {
      const mom = (state.meetingMinutes || []).find(x => x.id === id);
      if (!mom) return;
      const td = state.trustDetails || {};
      const org = getOrgLeadership();
      const dispDate = formatMomDisplayDate(mom.date);
      const condolences = Array.isArray(mom.condolences) ? mom.condolences : [];
      const topics = Array.isArray(mom.agendaTopics) && mom.agendaTopics.length
        ? mom.agendaTopics
        : [{ topicTitle: mom.title || 'विषय', details: mom.details || '', resolutionNo: 'ठराव क्र. ०१', resolutionText: mom.details || '', proposer: '', seconder: '', status: mom.status || 'सर्वानुमते मंजूर' }];
      const workItems = Array.isArray(mom.workItems) ? mom.workItems : [];

      const tharavHtml = `
        <div class="border-2 border-navy rounded-xl p-5 sm:p-6 bg-white text-gray-900 space-y-4 text-xs leading-relaxed">
          <!-- Official Letterhead Header matching Sindhudurg_Trust_MOM PDF -->
          <div class="text-center border-b-2 border-navy pb-3">
            <div class="text-[11px] font-bold text-bhagwa-dark tracking-wide">॥ जय शिवाजी ॥ OFFICIAL MINUTES OF MEETING &amp; RESOLUTIONS</div>
            <div class="flex items-center justify-center gap-3 mt-1">
              <img src="${OFFICIAL_LOGO_URL}" class="w-12 h-12 object-contain shrink-0" />
              <div class="text-left sm:text-center">
                <h2 class="text-base sm:text-lg font-bold text-navy uppercase">${esc(td.trustNameEnglish || 'SINDHUDURG MITRA MANDAL TRUST, AHMEDABAD')}</h2>
                <div class="text-[11px] text-gray-700 font-semibold">
                  Trust Reg. No.: ${esc(td.regNo || 'GUJ/23664/AHMEDABAD')} | Society Reg. No.: ${esc(td.societyRegNo || 'F/23245/Ahmedabad')} (Dt. ${esc(td.societyRegDate || '30/10/2026')})
                </div>
              </div>
            </div>
          </div>

          <!-- Metadata Grid Table -->
          <table class="w-full border-collapse border border-gray-300 text-xs">
            <tbody>
              <tr class="border-b border-gray-300">
                <td class="p-2 font-bold bg-navy-subtle text-navy w-1/3 border-r border-gray-300">सभेचा प्रकार (Meeting Type)</td>
                <td class="p-2 font-semibold">${esc(mom.meetingType)}</td>
              </tr>
              <tr class="border-b border-gray-300">
                <td class="p-2 font-bold bg-navy-subtle text-navy border-r border-gray-300">सभा क्रमांक (MOM / Ref. No.)</td>
                <td class="p-2 font-mono font-bold text-navy">${esc(mom.resolutionNo)}</td>
              </tr>
              <tr class="border-b border-gray-300">
                <td class="p-2 font-bold bg-navy-subtle text-navy border-r border-gray-300">दिनांक व वेळ (Date &amp; Time)</td>
                <td class="p-2"><strong>${esc(dispDate)}</strong> ${mom.timeText ? `| ${esc(mom.timeText)}` : ''}</td>
              </tr>
              <tr class="border-b border-gray-300">
                <td class="p-2 font-bold bg-navy-subtle text-navy border-r border-gray-300">सभेचे ठिकाण (Venue)</td>
                <td class="p-2 font-semibold">${esc(mom.venue)}</td>
              </tr>
              <tr>
                <td class="p-2 font-bold bg-navy-subtle text-navy border-r border-gray-300">सभेचे अध्यक्ष (Chairperson)</td>
                <td class="p-2 font-bold">${esc(mom.chairperson || org.presidentName || '')}</td>
              </tr>
            </tbody>
          </table>

          <div class="text-center font-bold text-sm text-navy bg-amber-50 border border-amber-300 py-1.5 rounded">
            MINUTES OF MEETING (MOM) / सभा इतिवृत्त व ठराव
          </div>

          <!-- Section 1: Attendees -->
          <div class="space-y-1">
            <h4 class="font-bold text-navy text-sm">१. उपस्थित कार्यकारिणी मंडळी व कार्यकर्ते</h4>
            <div class="p-2.5 rounded bg-gray-50 border border-gray-200 whitespace-pre-line">${esc(mom.attendees)}</div>
            <div class="text-[11px] text-gray-600"><strong>अनुपस्थित / रजाः</strong> ${esc(mom.absentNote || 'नोंदवहीप्रमाणे')}</div>
          </div>

          <!-- Section 2: Condolences (Optional) -->
          ${condolences.length ? `
          <div class="space-y-1">
            <h4 class="font-bold text-navy text-sm">${esc(mom.condolenceTitle || '२. मागील मीटिंग पासून शोक व श्रद्धांजली')}</h4>
            ${mom.condolenceIntro ? `<p class="text-gray-700">${esc(mom.condolenceIntro)}</p>` : ''}
            <div class="p-2.5 rounded bg-gray-50 border border-gray-200 grid grid-cols-1 sm:grid-cols-2 gap-1">
              ${condolences.map((c, i) => `<div>${i + 1}) ${esc(c)}</div>`).join('')}
            </div>
          </div>` : ''}

          <!-- Section 3: Resolutions -->
          <div class="space-y-2.5">
            <h4 class="font-bold text-navy text-sm">${condolences.length ? '३.' : '२.'} पूर्ण झालेली कामे, विषय व ठराव (Resolutions)</h4>
            ${topics.map(t => `
              <div class="p-3 rounded-lg border border-gray-300 bg-white space-y-1.5 print-break-inside-avoid">
                <div class="font-bold text-navy text-xs sm:text-sm">${esc(t.topicTitle)}</div>
                ${t.details ? `<div><strong>तपशील / चर्चाः</strong> <span class="whitespace-pre-line">${esc(t.details)}</span></div>` : ''}
                ${(t.resolutionNo || t.resolutionText) ? `
                  <div class="p-2 rounded bg-emerald-50/70 border border-emerald-200">
                    <strong>${esc(t.resolutionNo || 'ठराव')}:</strong> <span class="font-semibold">${esc(t.resolutionText)}</span>
                    <div class="flex flex-wrap items-center justify-between gap-2 mt-1 text-[11px] text-gray-700">
                      <span>${t.proposer ? `<strong>सूचकः</strong> ${esc(t.proposer)}` : ''} ${t.seconder ? `&nbsp;&nbsp;<strong>अनुमोदकः</strong> ${esc(t.seconder)}` : ''}</span>
                      <span class="font-bold text-emerald-800">✓ ${esc(t.status || 'सर्वानुमते मंजूर')}</span>
                    </div>
                  </div>` : ''}
              </div>
            `).join('')}
          </div>

          <!-- Section 4: Work Allocation Table -->
          ${workItems.length ? `
          <div class="space-y-1.5 print-break-inside-avoid">
            <h4 class="font-bold text-navy text-sm">${condolences.length ? '४.' : '३.'} कामाचे वाटप व पुढील कार्यवाही (Work Allocation)</h4>
            <table class="w-full border-collapse border border-gray-300 text-[11px]">
              <thead>
                <tr class="bg-navy text-white">
                  <th class="p-1.5 border border-gray-300 text-center w-8">क्र.</th>
                  <th class="p-1.5 border border-gray-300 text-left">कामाचा तपशील (Work / Action Item)</th>
                  <th class="p-1.5 border border-gray-300 text-left w-1/3">जबाबदार व्यक्ती</th>
                  <th class="p-1.5 border border-gray-300 text-center w-20">अंतिम तारीख</th>
                  <th class="p-1.5 border border-gray-300 text-center w-20">स्थिती</th>
                </tr>
              </thead>
              <tbody>
                ${workItems.map((w, idx) => `
                  <tr class="border-b border-gray-300">
                    <td class="p-1.5 border border-gray-300 text-center font-bold">${idx + 1}</td>
                    <td class="p-1.5 border border-gray-300">${esc(w.task)}</td>
                    <td class="p-1.5 border border-gray-300 font-semibold">${esc(w.responsible)}</td>
                    <td class="p-1.5 border border-gray-300 text-center">${esc(w.dueDate || '—')}</td>
                    <td class="p-1.5 border border-gray-300 text-center font-bold ${w.status === 'पूर्ण' ? 'text-emerald-700' : 'text-amber-800'}">${esc(w.status)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>` : ''}

          <!-- Closing & Three Signatures -->
          <div class="pt-2 text-xs font-medium text-gray-800">
            ${esc(mom.closingNote || 'अध्यक्षांच्या परवानगीने आभार प्रदर्शन करून सभा समाप्त झाल्याचे जाहीर करण्यात आले.')}
          </div>
          <div class="grid grid-cols-3 gap-4 pt-10 mt-4 border-t border-dashed border-gray-300 text-center text-xs print-break-inside-avoid">
            <div>
              <div class="border-t border-gray-500 pt-1 font-bold text-navy">सेक्रेटरी (Secretary)</div>
              <div class="text-[11px] font-semibold mt-0.5">${esc(mom.signSecretary || org.secretaryName || 'श्री हेमंत राणे')}</div>
            </div>
            <div>
              <div class="border-t border-gray-500 pt-1 font-bold text-navy">खजिनदार (Treasurer)</div>
              <div class="text-[11px] font-semibold mt-0.5">${esc(mom.signTreasurer || org.treasurerName || 'श्री सुधीर पेडणेकर')}</div>
            </div>
            <div>
              <div class="border-t border-gray-500 pt-1 font-bold text-navy">अध्यक्ष (President)</div>
              <div class="text-[11px] font-semibold mt-0.5">${esc(mom.signPresident || org.presidentName || 'श्री संतोष विश्वास गावडे')}</div>
            </div>
          </div>
        </div>
      `;
      const safeFile = (mom.resolutionNo || 'MOM').replace(/[^a-zA-Z0-9_-]+/g, '_');
      openProDocModal(`📜 अधिकृत सभा इतिवृत्त (${mom.resolutionNo})`, tharavHtml, `Sindhudurg_Trust_${safeFile}`);
    }

    // ==================== 7. ANNUAL COMPLIANCE & AUDIT REMINDERS ====================
    function updateComplianceStatus(id, statusVal) {
      ensureTrustProState(state);
      const item = state.complianceReminders.find(x => x.id === id);
      if (!item) return;
      item.status = statusVal;
      item.updatedAt = Date.now();
      appendAuditLog('UPDATE', 'Compliance', `कायदेशीर स्मरणपत्र स्थिती (${item.title}): ${statusVal}`);
      saveState();
      renderAll();
    }

    function addComplianceReminder() {
      if (!isKhajindarOrAdmin()) return;
      const title = requireInput('cmp-title', 'कार्याचा विषय');
      if (!title) return;
      ensureTrustProState(state);
      state.complianceReminders.push({
        id: uid('CMP'),
        title,
        authority: (document.getElementById('cmp-auth')?.value || '').trim() || 'Trust Compliance',
        dueDate: (document.getElementById('cmp-due')?.value || '').trim() || '-',
        status: 'बाकी',
        notes: (document.getElementById('cmp-notes')?.value || '').trim(),
        updatedAt: Date.now()
      });
      saveState();
      renderAll();
      showToast('✔ नवीन स्मरणपत्र जोडले गेले');
    }

    function deleteComplianceReminder(id) {
      if (!isAdminRole()) return;
      markDeleted(id);
      state.complianceReminders = (state.complianceReminders || []).filter(x => x.id !== id);
      saveState();
      renderAll();
    }

    // ==================== OVERRIDE PAGE 6 WITH FULL 6-TAB TRUST PRO & AUDIT HUB ====================
    const _v7RenderPage6SammelansOnly = renderPage6SammelansAndAudit;

    function setPage6SubTab(tabKey) {
      page6SubTab = tabKey;
      renderAll();
    }

    function renderPage6FYTab() {
      const fys = getAllAvailableFYs();
      if (selectedFY !== 'ALL' && !fys.includes(selectedFY)) selectedFY = fys[0] || '2026-27';
      const data = computeFYConsolidatedData(selectedFY);

      return `
        <div class="space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-navy-subtle/70 border border-navy/20">
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <strong class="text-navy">आर्थिक वर्ष निवडा (Financial Year):</strong>
              <select onchange="selectedFY=this.value; renderAll();" class="px-3 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-navy">
                ${fys.map(f => `<option value="${f}" ${selectedFY === f ? 'selected' : ''}>FY ${f} (1 Apr – 31 Mar)</option>`).join('')}
                <option value="ALL" ${selectedFY === 'ALL' ? 'selected' : ''}>सर्व आर्थिक वर्षे एकत्रित (All FYs)</option>
              </select>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" onclick="printFYConsolidatedReport('${selectedFY}')" class="px-3.5 py-1.5 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light">
                🖨️ FY ऑडिट अहवाल प्रिंट / PDF
              </button>
              <button type="button" onclick="exportForm10BECSV('${selectedFY}')" class="px-3.5 py-1.5 text-xs font-bold text-emerald-900 bg-emerald-100 border border-emerald-300 rounded-full hover:bg-emerald-200">
                ⬇ Form 10BD/10BE (80G) CSV
              </button>
            </div>
          </div>

          <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div class="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
              <div class="text-emerald-800 font-semibold">एकूण FY उत्पन्न (Total Income)</div>
              <div class="text-lg font-bold text-emerald-900 mt-0.5">${formatINR(data.totalIncome)}</div>
              <div class="text-[10px] text-emerald-700">संमेलन: ${formatINR(data.samVargani + data.samDonations + data.samOther)} • सामान्य: ${formatINR(data.genIncome)}</div>
            </div>
            <div class="p-3.5 rounded-xl bg-red-50 border border-red-200">
              <div class="text-red-800 font-semibold">एकूण FY खर्च (Total Expense)</div>
              <div class="text-lg font-bold text-red-900 mt-0.5">${formatINR(data.totalExpense)}</div>
              <div class="text-[10px] text-red-700">संमेलन: ${formatINR(data.samExpenses)} • सामान्य: ${formatINR(data.genExpenses)}</div>
            </div>
            <div class="p-3.5 rounded-xl bg-navy-subtle border border-navy/20">
              <div class="text-navy font-semibold">FY निव्वळ शिल्लक / तूट</div>
              <div class="text-lg font-bold ${data.surplus >= 0 ? 'text-emerald-800' : 'text-red-700'} mt-0.5">${formatINR(data.surplus)}</div>
              <div class="text-[10px] text-gray-600">CA Audit Surplus / Deficit</div>
            </div>
            <div class="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
              <div class="text-amber-900 font-semibold">या FY मधील संमेलने</div>
              <div class="text-lg font-bold text-amber-950 mt-0.5">${data.samBreakdown.length} संमेलन</div>
              <div class="text-[10px] text-amber-800">सामान्य व्यवहार: ${data.genList.length} नोंदी</div>
            </div>
          </div>

          <!-- Add General Non-Sammelan Trust Transaction -->
          <div class="p-4 rounded-xl border border-gray-200 bg-gray-50 space-y-2.5">
            <h3 class="text-sm font-bold text-navy">+ संमेलनाशिवाय सामान्य ट्रस्ट जमा / खर्च जोडा (Non-Sammelan Trust Entry)</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
              <select id="gtx-type" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg font-semibold">
                <option value="expense">🔴 सामान्य ट्रस्ट खर्च (Expense)</option>
                <option value="income">🟢 सामान्य ट्रस्ट जमा (Income)</option>
              </select>
              <select id="gtx-cat" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg">
                <option value="कार्यालयीन / स्टेशनरी खर्च">कार्यालयीन / स्टेशनरी खर्च</option>
                <option value="CA ऑडिट / कायदेशीर शुल्क">CA ऑडिट / कायदेशीर शुल्क</option>
                <option value="बँक व्याज (Bank Interest)">बँक व्याज (Bank Interest)</option>
                <option value="सामान्य ट्रस्ट देणगी">सामान्य ट्रस्ट देणगी</option>
                <option value="सामाजिक उपक्रम / मदत">सामाजिक उपक्रम / मदत</option>
                <option value="इतर ट्रस्ट व्यवहार">इतर ट्रस्ट व्यवहार</option>
              </select>
              <input id="gtx-date" type="date" value="${new Date().toISOString().slice(0, 10)}" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="gtx-amount" type="number" min="0" placeholder="रक्कम (₹) *" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="gtx-title" type="text" placeholder="तपशील (उदा. CA ऑडिट फी / बँक व्याज) *" class="sm:col-span-2 px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="gtx-party" type="text" placeholder="व्यक्ती / बँक / संस्था नाव" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <div class="flex gap-1.5">
                <select id="gtx-mode" class="w-1/2 px-2 py-2 bg-white border border-gray-300 rounded-lg">
                  <option value="Bank Transfer">Bank</option>
                  <option value="UPI">UPI</option>
                  <option value="Cash">Cash</option>
                  <option value="Cheque">Cheque</option>
                </select>
                <input id="gtx-ref" type="text" placeholder="Ref/बिल क्र." class="w-1/2 px-2 py-2 bg-white border border-gray-300 rounded-lg font-mono" />
              </div>
              <button type="button" onclick="addTrustGeneralTx()" class="sm:col-span-2 lg:col-span-4 py-2 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light">
                + सामान्य ट्रस्ट व्यवहार सेव्ह करा
              </button>
            </div>
          </div>

          <div class="overflow-x-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th class="py-2 px-2.5">दिनांक</th>
                  <th class="py-2 px-2.5">प्रकार</th>
                  <th class="py-2 px-2.5">विभाग व तपशील</th>
                  <th class="py-2 px-2.5">पार्टी / रेफरन्स</th>
                  <th class="py-2 px-2.5">माध्यम</th>
                  <th class="py-2 px-2.5 text-right">रक्कम (₹)</th>
                  <th class="py-2 px-2.5 text-right">बिल / व्हाउचर</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                ${data.genList.length ? data.genList.map(tx => `
                  <tr>
                    <td class="py-2 px-2.5 whitespace-nowrap">${esc(tx.date)}</td>
                    <td class="py-2 px-2.5"><span class="px-2 py-0.5 rounded font-bold ${tx.type === 'income' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}">${tx.type === 'income' ? 'जमा' : 'खर्च'}</span></td>
                    <td class="py-2 px-2.5"><div class="font-semibold">${esc(tx.title)}</div><div class="text-[10px] text-gray-500">${esc(tx.category)}</div></td>
                    <td class="py-2 px-2.5">${esc(tx.party || '-')} ${tx.refNo ? `<span class="font-mono text-[10px] text-navy">(${esc(tx.refNo)})</span>` : ''}</td>
                    <td class="py-2 px-2.5">${esc(tx.mode)}</td>
                    <td class="py-2 px-2.5 text-right font-bold ${tx.type === 'income' ? 'text-emerald-700' : 'text-red-700'}">${formatINR(tx.amount)}</td>
                    <td class="py-2 px-2.5 text-right whitespace-nowrap space-x-1">
                      ${tx.type === 'expense' ? `
                        <label class="inline-block cursor-pointer px-2 py-0.5 text-[11px] rounded border ${tx.billImg ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-gray-50 text-gray-700 border-gray-300'}">
                          ${tx.billImg ? '📎 ✔' : '📎 बिल'}
                          <input type="file" accept="image/*" class="hidden" onchange="uploadExpenseBillImage('${tx.id}', this, true)" />
                        </label>
                        <button type="button" onclick="openExpenseVoucherModal('${tx.id}', true)" class="px-2 py-0.5 text-[11px] font-semibold text-navy bg-navy-subtle border border-navy/20 rounded">🧾 व्हाउचर</button>
                      ` : ''}
                      ${isAdminRole() ? `<button type="button" onclick="deleteTrustGeneralTx('${tx.id}')" class="text-red-600 px-1">✕</button>` : ''}
                    </td>
                  </tr>`).join('') : '<tr><td colspan="7" class="py-4 text-center text-gray-400">या आर्थिक वर्षात अद्याप सामान्य ट्रस्ट व्यवहार नाहीत.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderPage6BankCashTab() {
      const bc = computeBankVsCashSummary();
      const typeLabels = {
        deposit_to_bank: '🏦 रोख बँकेत भरले (Cash → Bank)',
        withdraw_to_cash: '💵 बँकेतून रोख काढले (Bank → Cash)',
        bank_interest: '📈 बँक व्याज जमा (Bank Interest)',
        bank_charges: '📉 बँक शुल्क वजा (Bank Charges)'
      };
      return `
        <div class="space-y-5">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div class="p-4 rounded-xl bg-indigo-50 border-2 border-indigo-200">
              <div class="text-indigo-900 font-bold">🏦 सध्याची बँक शिल्लक (Current Bank Balance)</div>
              <div class="text-2xl font-bold text-indigo-950 mt-1">${formatINR(bc.currentBankBalance)}</div>
              <div class="text-[11px] text-indigo-700 mt-1">UPI/बँक जमा: ${formatINR(bc.bankIncome)} • बँक जमा रोख: ${formatINR(bc.cashDepositedToBank)} • बँक खर्च: ${formatINR(bc.bankExpense)}</div>
            </div>
            <div class="p-4 rounded-xl bg-amber-50 border-2 border-amber-200">
              <div class="text-amber-900 font-bold">💵 सध्याची हातातील रोकड (Cash-in-Hand)</div>
              <div class="text-2xl font-bold text-amber-950 mt-1">${formatINR(bc.currentCashBalance)}</div>
              <div class="text-[11px] text-amber-800 mt-1">रोख जमा: ${formatINR(bc.cashIncome)} • रोख खर्च: ${formatINR(bc.cashExpense)} • बँकेत भरले: ${formatINR(bc.cashDepositedToBank)}</div>
            </div>
            <div class="p-4 rounded-xl bg-emerald-50 border-2 border-emerald-200">
              <div class="text-emerald-900 font-bold">💰 एकूण उपलब्ध ट्रस्ट निधी (Bank + Cash)</div>
              <div class="text-2xl font-bold text-emerald-900 mt-1">${formatINR(bc.totalLiquidFunds)}</div>
              <div class="text-[11px] text-emerald-700 mt-1">बँक व्याज: ${formatINR(bc.bankInterest)} • बँक शुल्क: ${formatINR(bc.bankCharges)}</div>
            </div>
          </div>

          <!-- Opening Bank & Cash Setup -->
          <div class="p-4 rounded-xl border border-amber-200 bg-amber-50/40 flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label class="block font-semibold text-gray-700 mb-1">आरंभिक बँक शिल्लक (Opening Bank ₹)</label>
              <input id="bc-open-bank" type="number" value="${bc.openingBank}" class="px-3 py-1.5 bg-white border border-gray-300 rounded-lg font-bold w-40" />
            </div>
            <div>
              <label class="block font-semibold text-gray-700 mb-1">आरंभिक रोख शिल्लक (Opening Cash ₹)</label>
              <input id="bc-open-cash" type="number" value="${bc.openingCash}" class="px-3 py-1.5 bg-white border border-gray-300 rounded-lg font-bold w-40" />
            </div>
            <button type="button" onclick="updateTrustOpeningBalances()" class="px-4 py-2 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light">
              ✔ आरंभिक शिल्लक अपडेट करा
            </button>
          </div>

          <!-- Add Bank <-> Cash Entry -->
          <div class="p-4 rounded-xl border border-gray-200 bg-gray-50 space-y-2.5 text-xs">
            <h3 class="text-sm font-bold text-navy">+ बँक-रोकड व्यवहार जोडा (Cash Deposit / Withdrawal / Bank Interest)</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <select id="bc-type" class="lg:col-span-2 px-2.5 py-2 bg-white border border-gray-300 rounded-lg font-semibold">
                <option value="deposit_to_bank">🏦 रोख बँकेत भरले (Cash → Bank)</option>
                <option value="withdraw_to_cash">💵 बँकेतून रोख काढले (Bank → Cash)</option>
                <option value="bank_interest">📈 बँक व्याज जमा (Bank Interest)</option>
                <option value="bank_charges">📉 बँक शुल्क वजा (Bank Charges)</option>
              </select>
              <input id="bc-date" type="date" value="${new Date().toISOString().slice(0, 10)}" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="bc-amount" type="number" min="0" placeholder="रक्कम (₹) *" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="bc-ref" type="text" placeholder="स्लिप / UTR क्र." class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg font-mono" />
              <input id="bc-notes" type="text" placeholder="शेरा / तपशील (उदा. खजिनदारांनी बँकेत रोख जमा केली)" class="sm:col-span-2 lg:col-span-4 px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <button type="button" onclick="addBankCashEntry()" class="py-2 font-bold text-white bg-navy rounded-full hover:bg-navy-light">+ नोंद सेव्ह करा</button>
            </div>
          </div>

          <div class="overflow-x-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-gray-50 border-b border-gray-200">
                <tr><th class="py-2 px-2.5">दिनांक</th><th class="py-2 px-2.5">व्यवहार प्रकार</th><th class="py-2 px-2.5">स्लिप / Ref</th><th class="py-2 px-2.5">शेरा</th><th class="py-2 px-2.5 text-right">रक्कम (₹)</th><th class="py-2 px-2"></th></tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                ${(state.bankCashLedger || []).length ? state.bankCashLedger.map(e => `
                  <tr>
                    <td class="py-2 px-2.5">${esc(e.date)}</td>
                    <td class="py-2 px-2.5 font-semibold">${typeLabels[e.entryType] || esc(e.entryType)}</td>
                    <td class="py-2 px-2.5 font-mono">${esc(e.refNo || '-')}</td>
                    <td class="py-2 px-2.5">${esc(e.notes || '-')}</td>
                    <td class="py-2 px-2.5 text-right font-bold text-navy">${formatINR(e.amount)}</td>
                    <td class="py-2 px-2 text-right">${isAdminRole() ? `<button type="button" onclick="deleteBankCashEntry('${e.id}')" class="text-red-600">✕</button>` : ''}</td>
                  </tr>`).join('') : '<tr><td colspan="6" class="py-4 text-center text-gray-400">अद्याप कोणतीही बँक-रोकड हस्तांतरण नोंद नाही.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderPage6AssetsTab() {
      const assets = state.trustAssets || [];
      const totalVal = assets.reduce((s, a) => s + (Number(a.value) || 0), 0);
      return `
        <div class="space-y-5">
          <div class="p-4 rounded-xl bg-navy-subtle/70 border border-navy/20 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div><strong class="text-sm text-navy">📦 ट्रस्ट मालमत्ता व साहित्य नोंदवही (Assets & Inventory Register)</strong><div class="text-gray-600">ट्रस्टच्या मालकीच्या कायमस्वरूपी वस्तू, खरेदी मूल्य व ताब्याचा तपशील.</div></div>
            <div class="text-right"><div class="text-gray-600">एकूण मालमत्ता मूल्य</div><div class="text-lg font-bold text-navy">${formatINR(totalVal)} (${assets.length} वस्तू)</div></div>
          </div>

          <div class="p-4 rounded-xl border border-gray-200 bg-gray-50 space-y-2.5 text-xs">
            <h3 class="text-sm font-bold text-navy">+ नवीन ट्रस्ट मालमत्ता / साहित्य जोडा</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              <input id="ast-name" type="text" placeholder="वस्तूचे नाव (उदा. स्टेज बॅनर / माईक सेट) *" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <select id="ast-cat" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg">
                <option value="कार्यक्रम साहित्य">कार्यक्रम साहित्य</option>
                <option value="फर्निचर व भांडी">फर्निचर व भांडी</option>
                <option value="इलेक्ट्रॉनिक / साउंड">इलेक्ट्रॉनिक / साउंड</option>
                <option value="कार्यालयीन साहित्य">कार्यालयीन साहित्य</option>
              </select>
              <input id="ast-qty" type="number" min="1" value="1" placeholder="संख्या (Qty)" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="ast-val" type="number" min="0" placeholder="खरेदी किंमत (₹)" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="ast-date" type="date" value="${new Date().toISOString().slice(0, 10)}" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="ast-cust" type="text" placeholder="कोणाकडे ठेवले आहे (Custodian नाव व मो.)" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="ast-loc" type="text" placeholder="ठिकाण (उदा. ऑफिस / पालडी)" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <select id="ast-cond" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg">
                <option value="चांगली स्थिती">चांगली स्थिती (Good)</option>
                <option value="दुरुस्ती आवश्यक">दुरुस्ती आवश्यक</option>
                <option value="निरुपयोगी / बाद">निरुपयोगी / बाद</option>
              </select>
              <button type="button" onclick="addTrustAsset()" class="sm:col-span-2 lg:col-span-4 py-2 font-bold text-white bg-navy rounded-full hover:bg-navy-light">+ मालमत्ता सेव्ह करा</button>
            </div>
          </div>

          <div class="overflow-x-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-gray-50 border-b border-gray-200">
                <tr><th class="py-2 px-2.5">वस्तू व प्रकार</th><th class="py-2 px-2.5">संख्या</th><th class="py-2 px-2.5">खरेदी दिनांक</th><th class="py-2 px-2.5">ताबा (Custodian) व ठिकाण</th><th class="py-2 px-2.5">स्थिती</th><th class="py-2 px-2.5 text-right">मूल्य (₹)</th><th class="py-2 px-2"></th></tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                ${assets.length ? assets.map(a => `
                  <tr>
                    <td class="py-2 px-2.5"><div class="font-semibold">${esc(a.name)}</div><div class="text-[10px] text-gray-500">${esc(a.category)}</div></td>
                    <td class="py-2 px-2.5 font-semibold">${a.qty}</td>
                    <td class="py-2 px-2.5">${esc(a.purchaseDate || '-')}</td>
                    <td class="py-2 px-2.5">${esc(a.custodian || '-')} ${a.location ? `(${esc(a.location)})` : ''}</td>
                    <td class="py-2 px-2.5">${esc(a.condition)}</td>
                    <td class="py-2 px-2.5 text-right font-bold text-navy">${formatINR(a.value)}</td>
                    <td class="py-2 px-2 text-right">${isAdminRole() ? `<button type="button" onclick="deleteTrustAsset('${a.id}')" class="text-red-600">✕</button>` : ''}</td>
                  </tr>`).join('') : '<tr><td colspan="7" class="py-4 text-center text-gray-400">अद्याप कोणतीही ट्रस्ट मालमत्ता नोंदवलेली नाही.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    function renderPage6MOMTab() {
      const list = state.meetingMinutes || [];
      const org = getOrgLeadership();
      const todayIso = new Date().toISOString().slice(0, 10);
      const defaultRef = `MOM/2026-27 / ${todayIso.slice(8,10)}-${todayIso.slice(5,7)}-${todayIso.slice(2,4)}`;
      const canEditMom = isAdminRole();

      const adminFormHtml = canEditMom ? `
          <!-- Audit Importance Notice Banner -->
          <div class="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 leading-relaxed">
            <strong>⚖️ ट्रस्ट ऑडिटसाठी महत्त्वपूर्ण (Trust Audit Compliance):</strong> ट्रस्ट नोंदणी (<span class="font-mono font-bold">GUJ/23664/AHMEDABAD</span>) झाल्यानंतर वार्षिक CA ऑडिट, बँक खाते संचालन, खर्चाची मंजुरी व चॅरिटी कमिशनर अहवालासाठी <strong>अधिकृत सभा इतिवृत्त व ठराव (MOM &amp; Resolutions)</strong> अनिवार्य असतात. फक्त <strong>अध्यक्ष / Admin</strong> नवीन MOM जोडू किंवा एडिट करू शकतात.
          </div>

          <!-- Structured MOM Form matching Sindhudurg_Trust_MOM___2026-27___06-12-26.pdf -->
          <div id="mom-form-box" class="p-4 sm:p-5 rounded-xl border-2 border-navy/25 bg-gray-50 space-y-4 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2.5">
              <div>
                <h3 class="text-sm sm:text-base font-bold text-navy">
                  ${momFormDraft.editingId ? '✏️ सभा इतिवृत्त एडिट करा (Edit Official MOM)' : '+ नवीन अधिकृत सभा इतिवृत्त व ठराव नोंदवा (Admin Only)'}
                </h3>
                <p class="text-[11px] text-gray-500">सेव्ह केल्यावर सर्व सदस्य, कार्यकर्ता व खजिनदार यांना ही अधिकृत प्रत पाहता येईल.</p>
              </div>
              ${momFormDraft.editingId ? `<button type="button" onclick="resetMomFormDraft(); renderAll();" class="px-3 py-1 text-xs font-semibold text-gray-700 bg-white border border-gray-300 rounded-full">नवीन फॉर्म उघडा</button>` : ''}
            </div>

            <!-- 1. Basic Meeting Metadata -->
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <div>
                <label class="block font-semibold text-gray-700 mb-1">सभेचा प्रकार (Meeting Type) *</label>
                <select id="mom-type" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg font-semibold">
                  <option value="साधारण सभा / कार्यकारिणी सभा (General / Committee Meeting)">साधारण सभा / कार्यकारिणी सभा</option>
                  <option value="कार्यकारिणी सभा (Committee Meeting)">कार्यकारिणी सभा (Committee)</option>
                  <option value="वार्षिक सर्वसाधारण सभा (AGM)">वार्षिक सर्वसाधारण सभा (AGM)</option>
                  <option value="विशेष सभा (Special Meeting)">विशेष सभा (Special Meeting)</option>
                </select>
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">सभा क्रमांक (MOM / Ref. No.) *</label>
                <input id="mom-resno" type="text" value="${defaultRef}" placeholder="उदा. MOM/2026-27 / 06-12-26" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg font-mono font-bold text-navy" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">सभा दिनांक (Date) *</label>
                <input id="mom-date" type="date" value="${todayIso}" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">वार व वेळ (Day &amp; Time)</label>
                <input id="mom-time" type="text" value="वेळः रविवार, संध्याकाळी ५:०० वाजता" placeholder="वेळः रविवार, संध्याकाळी ५:०० वाजता" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">सभेचे ठिकाण (Venue) *</label>
                <input id="mom-venue" type="text" value="श्री गणपती मंदिर, मेघाणी नगर, अहमदाबाद" placeholder="सभेचे ठिकाण" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">सभेचे अध्यक्ष (Chairperson) *</label>
                <input id="mom-chairperson" type="text" value="${esc(org.presidentName || 'श्री संतोष विश्वास गावडे')}" placeholder="सभेचे अध्यक्ष नाव" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg font-semibold" />
              </div>
            </div>

            <!-- 2. Attendees -->
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div class="sm:col-span-2">
                <label class="block font-semibold text-gray-700 mb-1">१. उपस्थित कार्यकारिणी मंडळी व कार्यकर्ते (नावे व एकूण संख्या) *</label>
                <textarea id="mom-attendees" rows="2" placeholder="उदा. १. रविकांत गावडे, २. सुधीर पेडणेकर, ... (एकूण उपस्थितीः 15 सदस्य)" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg"></textarea>
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">अनुपस्थित / रजा</label>
                <input id="mom-absent" type="text" value="नोंदवहीप्रमाणे" class="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              </div>
            </div>

            <!-- 3. Condolences (Optional) -->
            <div class="p-3 rounded-lg bg-white border border-gray-200 space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-bold text-navy">२. शोक व श्रद्धांजली नोंदी (असल्यास — रिकामे ठेवल्यास प्रिंटवर येणार नाही)</span>
                <button type="button" onclick="addMomCondolenceRow()" class="px-2.5 py-1 text-[11px] font-bold text-navy bg-navy-subtle border border-navy/20 rounded-full hover:bg-navy hover:text-white">+ नाव जोडा</button>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input id="mom-cond-title" type="text" value="२. मागील मीटिंग पासून शोक व श्रद्धांजली" class="px-2.5 py-1.5 bg-gray-50 border border-gray-300 rounded-lg font-semibold" />
                <input id="mom-cond-intro" type="text" placeholder="प्रस्तावना ओळ (उदा. मागील मीटिंग पासून निधन पावलेले सभासद व आप्तः)" class="px-2.5 py-1.5 bg-gray-50 border border-gray-300 rounded-lg" />
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                ${momFormDraft.condolences.map((c, idx) => `
                  <div class="flex items-center gap-1.5">
                    <span class="text-gray-500 font-bold w-5">${idx + 1})</span>
                    <input type="text" value="${esc(c)}" placeholder="निधन पावलेल्या सभासदाचे / आप्ताचे नाव व विभाग" class="mom-cond-input flex-1 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg" />
                    <button type="button" onclick="removeMomCondolenceRow(${idx})" class="px-2 py-1 text-red-600 hover:bg-red-50 rounded">✕</button>
                  </div>
                `).join('')}
              </div>
            </div>

            <!-- 4. Agenda Topics & Resolutions -->
            <div class="p-3 rounded-lg bg-white border border-gray-200 space-y-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-bold text-navy">३. सभेतील विषय, चर्चा व मंजूर ठराव (Resolutions) *</span>
                <button type="button" onclick="addMomTopicRow()" class="px-3 py-1 text-[11px] font-bold text-white bg-navy rounded-full hover:bg-navy-light">+ नवीन विषय / ठराव जोडा</button>
              </div>
              <div class="space-y-3">
                ${momFormDraft.topics.map((t, idx) => `
                  <div class="mom-topic-card p-3 rounded-lg bg-gray-50 border border-gray-300 space-y-2">
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-bold text-navy">विषय व ठराव #${idx + 1}</span>
                      <button type="button" onclick="removeMomTopicRow(${idx})" class="text-xs text-red-600 font-semibold px-2 py-0.5 hover:bg-red-50 rounded">✕ काढा</button>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input type="text" value="${esc(t.topicTitle)}" placeholder="विषय शीर्षक (उदा. विषय 1: बँक खाते संचालन व खर्चास मंजुरी) *" class="mom-t-title sm:col-span-2 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-bold" />
                      <input type="text" value="${esc(t.resolutionNo)}" placeholder="ठराव क्र. (उदा. ठराव क्र. ०१)" class="mom-t-resno px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-mono font-bold text-navy" />
                    </div>
                    <textarea rows="2" placeholder="तपशील / चर्चा (उदा. १) हॉल बुक झालेला आहे. २) पावती बुक प्रिंट झालेली आहे...)" class="mom-t-details w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg">${esc(t.details)}</textarea>
                    <textarea rows="2" placeholder='ठरावाचा मजकूर (उदा. "सदर ठराव सर्वानुमते मंजूर करण्यात आला.") *' class="mom-t-restext w-full px-2.5 py-1.5 bg-emerald-50/40 border border-emerald-300 rounded-lg font-semibold">${esc(t.resolutionText)}</textarea>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input type="text" value="${esc(t.proposer)}" placeholder="सूचक (Proposer नाव)" class="mom-t-proposer px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg" />
                      <input type="text" value="${esc(t.seconder)}" placeholder="अनुमोदक (Seconder नाव)" class="mom-t-seconder px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg" />
                      <select class="mom-t-status px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-emerald-800">
                        <option value="सर्वानुमते मंजूर" ${t.status === 'सर्वानुमते मंजूर' ? 'selected' : ''}>✓ सर्वानुमते मंजूर</option>
                        <option value="बहुमताने मंजूर" ${t.status === 'बहुमताने मंजूर' ? 'selected' : ''}>✓ बहुमताने मंजूर</option>
                        <option value="प्रलंबित (Pending)" ${t.status === 'प्रलंबित (Pending)' ? 'selected' : ''}>⏳ प्रलंबित</option>
                      </select>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>

            <!-- 5. Work Allocation Table -->
            <div class="p-3 rounded-lg bg-white border border-gray-200 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-bold text-navy">४. कामाचे वाटप व पुढील कार्यवाही (Work Allocation Table)</span>
                <button type="button" onclick="addMomWorkRow()" class="px-3 py-1 text-[11px] font-bold text-navy bg-navy-subtle border border-navy/25 rounded-full hover:bg-navy hover:text-white">+ नवीन काम जोडा</button>
              </div>
              <div class="space-y-2">
                ${momFormDraft.workItems.map((w, idx) => `
                  <div class="mom-work-row grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-lg bg-gray-50 border border-gray-200 items-center">
                    <div class="sm:col-span-5 flex items-center gap-1.5">
                      <span class="font-bold text-navy w-5">${idx + 1}.</span>
                      <input type="text" value="${esc(w.task)}" placeholder="कामाचा तपशील (Work / Action Item)" class="mom-w-task flex-1 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg" />
                    </div>
                    <div class="sm:col-span-3">
                      <input type="text" value="${esc(w.responsible)}" placeholder="जबाबदार व्यक्ती (उदा. १) नाव, २) नाव)" class="mom-w-resp w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg" />
                    </div>
                    <div class="sm:col-span-2">
                      <input type="text" value="${esc(w.dueDate)}" placeholder="अंतिम तारीख" class="mom-w-due w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg" />
                    </div>
                    <div class="sm:col-span-2 flex items-center gap-1">
                      <select class="mom-w-status flex-1 px-2 py-1.5 bg-white border border-gray-300 rounded-lg font-semibold">
                        <option value="सुरू आहे" ${w.status === 'सुरू आहे' ? 'selected' : ''}>सुरू आहे</option>
                        <option value="बाकी" ${w.status === 'बाकी' ? 'selected' : ''}>बाकी</option>
                        <option value="पूर्ण" ${w.status === 'पूर्ण' ? 'selected' : ''}>पूर्ण</option>
                      </select>
                      <button type="button" onclick="removeMomWorkRow(${idx})" class="px-1.5 py-1 text-red-600 hover:bg-red-50 rounded">✕</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>

            <!-- 6. Closing & Official Signatures -->
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div class="sm:col-span-3">
                <label class="block font-semibold text-gray-700 mb-1">सभा समारोप ओळ</label>
                <input id="mom-closing" type="text" value="अध्यक्षांच्या परवानगीने आभार प्रदर्शन करून सभा समाप्त झाल्याचे जाहीर करण्यात आले." class="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">सेक्रेटरी (Secretary) स्वाक्षरी नाव</label>
                <input id="mom-sign-sec" type="text" value="${esc(org.secretaryName || 'श्री हेमंत राणे')}" class="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-semibold" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">खजिनदार (Treasurer) स्वाक्षरी नाव</label>
                <input id="mom-sign-treas" type="text" value="${esc(org.treasurerName || 'श्री सुधीर पेडणेकर')}" class="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-semibold" />
              </div>
              <div>
                <label class="block font-semibold text-gray-700 mb-1">अध्यक्ष (President) स्वाक्षरी नाव</label>
                <input id="mom-sign-pres" type="text" value="${esc(org.presidentName || 'श्री संतोष विश्वास गावडे')}" class="w-full px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-semibold" />
              </div>
            </div>

            <button type="button" onclick="addMeetingMinute()" class="w-full py-2.5 text-sm font-bold text-white bg-navy rounded-full hover:bg-navy-light shadow-sm">
              ✔ अधिकृत सभा इतिवृत्त व ठराव (MOM) सेव्ह करा व प्रत पहा
            </button>
          </div>
      ` : `
          <div class="p-3.5 rounded-xl bg-navy-subtle border border-navy/20 text-xs text-navy flex flex-wrap items-center justify-between gap-2">
            <span>📜 <strong>अधिकृत सभा इतिवृत्ते व ठराव (MOM):</strong> सर्व सदस्य व कार्यकर्त्यांना पाहण्यासाठी आणि प्रिंट/PDF डाउनलोड करण्यासाठी उपलब्ध (फक्त अध्यक्ष / Admin नवीन MOM जोडू किंवा एडिट करू शकतात).</span>
          </div>
      `;

      return `
        <div class="space-y-5">
          ${adminFormHtml}

          <!-- Saved MOM Records List (Visible to All Roles) -->
          <div class="space-y-3">
            <h4 class="text-sm font-bold text-navy">📚 अधिकृत सभा इतिवृत्ते व ठराव (${list.length})</h4>
            ${list.length ? list.map(m => {
              const tCount = Array.isArray(m.agendaTopics) ? m.agendaTopics.length : 1;
              const wCount = Array.isArray(m.workItems) ? m.workItems.length : 0;
              return `
              <div class="ufx-card p-4 bg-white border border-gray-200 text-xs space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span class="font-mono font-bold text-navy bg-navy-subtle px-2.5 py-0.5 rounded">${esc(m.resolutionNo)}</span>
                    <strong class="text-sm text-gray-900 ml-1.5">${esc(m.title)}</strong>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <button type="button" onclick="openTharavPrintModal('${m.id}')" class="px-3 py-1 text-xs font-bold text-white bg-navy rounded-full hover:bg-navy-light">🖨️ अधिकृत MOM प्रत / PDF</button>
                    ${canEditMom ? `<button type="button" onclick="editMeetingMinute('${m.id}')" class="px-2.5 py-1 text-xs font-semibold text-navy bg-navy-subtle border border-navy/20 rounded-full hover:bg-navy hover:text-white">✏️ एडिट</button>` : ''}
                    ${canEditMom ? `<button type="button" onclick="deleteMeetingMinute('${m.id}')" class="text-red-600 px-1.5 py-1 hover:bg-red-50 rounded">✕</button>` : ''}
                  </div>
                </div>
                <div class="text-gray-600">
                  📅 <strong>${esc(formatMomDisplayDate(m.date))}</strong> • ${esc(m.meetingType)} • 📍 ${esc(m.venue)} •
                  <span class="font-semibold text-navy">${tCount} ठराव</span> • <span class="font-semibold text-amber-800">${wCount} कामांचे वाटप</span>
                </div>
                <div class="p-2.5 rounded bg-gray-50 border border-gray-200 whitespace-pre-line text-gray-800">${esc(m.details)}</div>
              </div>`;
            }).join('') : '<div class="p-6 text-center text-xs text-gray-400 border border-dashed border-gray-300 rounded-xl">अद्याप कोणतेही सभा इतिवृत्त नोंदवलेले नाही.</div>'}
          </div>
        </div>
      `;
    }

    function renderPage6ComplianceTab() {
      const list = state.complianceReminders || [];
      return `
        <div class="space-y-5">
          <div class="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
            <strong>⏰ नोंदणीकृत गुजरात ट्रस्ट वार्षिक कायदेशीर व ऑडिट स्मरणपत्रे:</strong> दरवर्षी Charity Commissioner व Income Tax विभागाची सर्व कायदेशीर पूर्तता वेळेत पूर्ण करण्यासाठी हा ट्रॅकर वापरा.
          </div>

          <div class="overflow-x-auto border border-gray-200 rounded-xl">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-gray-50 border-b border-gray-200">
                <tr><th class="py-2 px-3">कायदेशीर कार्य (Compliance Task)</th><th class="py-2 px-3">विभाग (Authority)</th><th class="py-2 px-3">अंतिम मुदत (Due Date)</th><th class="py-2 px-3">स्थिती</th><th class="py-2 px-2"></th></tr>
              </thead>
              <tbody class="divide-y divide-gray-100">
                ${list.map(c => `
                  <tr>
                    <td class="py-2.5 px-3"><div class="font-bold text-navy">${esc(c.title)}</div>${c.notes ? `<div class="text-[11px] text-gray-500 mt-0.5">${esc(c.notes)}</div>` : ''}</td>
                    <td class="py-2.5 px-3 text-gray-700">${esc(c.authority)}</td>
                    <td class="py-2.5 px-3 font-semibold text-amber-900 whitespace-nowrap">${esc(c.dueDate)}</td>
                    <td class="py-2.5 px-3 w-36">
                      <select onchange="updateComplianceStatus('${c.id}', this.value)" class="w-full px-2 py-1 text-xs font-bold rounded border ${getStatusBadgeClass(c.status)}">
                        ${['बाकी', 'सुरू आहे', 'पूर्ण'].map(s => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                      </select>
                    </td>
                    <td class="py-2.5 px-2 text-right">${isAdminRole() ? `<button type="button" onclick="deleteComplianceReminder('${c.id}')" class="text-red-600">✕</button>` : ''}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>

          <div class="p-4 rounded-xl border border-gray-200 bg-gray-50 text-xs space-y-2">
            <h3 class="font-bold text-navy">+ नवीन स्मरणपत्र जोडा (Add Custom Reminder)</h3>
            <div class="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input id="cmp-title" type="text" placeholder="कार्याचा विषय *" class="sm:col-span-2 px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="cmp-auth" type="text" placeholder="विभाग / संस्था" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="cmp-due" type="text" placeholder="अंतिम तारीख (उदा. 30 सप्टेंबर)" class="px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <input id="cmp-notes" type="text" placeholder="तपशील / टिप (Optional)" class="sm:col-span-3 px-2.5 py-2 bg-white border border-gray-300 rounded-lg" />
              <button type="button" onclick="addComplianceReminder()" class="py-2 font-bold text-white bg-navy rounded-full hover:bg-navy-light">+ जोडा</button>
            </div>
          </div>
        </div>
      `;
    }

    renderPage6SammelansAndAudit = function() {
      ensureMultiSammelanState(state);
      ensureTrustProState(state);

      if (isKaryakartaRole()) {
        page6SubTab = 'mom';
        return `<div>${renderPage6MOMTab()}</div>`;
      }

      const tabs = [
        { id: 'sammelans', label: '📅 संमेलने व ऑडिट' },
        { id: 'fy', label: '📆 आर्थिक वर्ष (FY)' },
        { id: 'bankcash', label: '🏦 बँक व रोकड' },
        { id: 'assets', label: '📦 मालमत्ता (Assets)' },
        { id: 'mom', label: '📜 सभा व ठराव' },
        { id: 'compliance', label: '⏰ ऑडिट स्मरणपत्रे' },
        { id: 'archive', label: '🗄️ Archive' }
      ];

      const tabsBar = `
        <div class="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-[#F4EFE8] border border-[#E6DDD0] mb-5">
          ${tabs.map(t => `
            <button type="button" onclick="setPage6SubTab('${t.id}')"
              class="px-3.5 py-2 rounded-xl text-xs font-bold transition ${page6SubTab === t.id ? 'bg-navy text-white shadow-sm' : 'text-gray-700 hover:bg-white'}">
              ${t.label}
            </button>`).join('')}
        </div>
      `;

      let inner = '';
      if (page6SubTab === 'sammelans') {
        inner = _v7RenderPage6SammelansOnly();
      } else if (page6SubTab === 'mom') {
        inner = renderPage6MOMTab();
      } else if (!isKhajindarOrAdmin()) {
        inner = `<div class="p-8 rounded-xl border border-amber-200 bg-amber-50 text-center space-y-3 text-xs text-gray-700">
          <div class="text-base font-bold text-navy">मर्यादित प्रवेश (Khajindar / Admin Only)</div>
          <p>हा आर्थिक ऑडिट विभाग फक्त <strong>खजिनदार</strong> किंवा <strong>अध्यक्ष / Admin</strong> यांच्यासाठी आहे. सभा इतिवृत्त व ठराव पाहण्यासाठी <strong>'📜 सभा व ठराव'</strong> टॅब निवडा.</p>
          <div class="flex flex-wrap justify-center gap-2">
            <button type="button" onclick="setPage6SubTab('mom')" class="px-4 py-2 text-xs font-bold text-navy bg-white border border-navy rounded-full">📜 सभा व ठराव पहा</button>
            <button type="button" onclick="openRoleModal()" class="px-4 py-2 text-xs font-bold text-white bg-navy rounded-full">खजिनदार / अध्यक्ष लॉगिन करा</button>
          </div>
        </div>`;
      } else if (page6SubTab === 'fy') {
        inner = renderPage6FYTab();
      } else if (page6SubTab === 'bankcash') {
        inner = renderPage6BankCashTab();
      } else if (page6SubTab === 'assets') {
        inner = renderPage6AssetsTab();
      } else if (page6SubTab === 'compliance') {
        inner = renderPage6ComplianceTab();
      } else if (page6SubTab === 'archive') {
        inner = renderPage6ArchiveTab();
      }

      return `<div>${tabsBar}${inner}</div>`;
    };

    // ==================== CENTRAL DELETE ARCHIVE & ADMIN RESTORE HUB ====================
    function ensureCentralArchiveState() {
      if (!Array.isArray(state.deletedRecordsArchive)) state.deletedRecordsArchive = [];
      if (!Array.isArray(state.deletedMemberArchive)) state.deletedMemberArchive = [];
      if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
    }

    function archiveDeletedRecord(category, record, listKey, extraMeta) {
      if (!record) return;
      ensureCentralArchiveState();
      const recId = record.id || record.archiveId || ('ARC-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
      const actor = (typeof userSession !== 'undefined' && (userSession?.name || userSession?.role)) || 'Karyakarta / Admin';
      const label = record.fullName || record.name || record.memberName || record.title || record.category || record.membershipId || record.receiptNo || recId;
      const mobile = record.mobile || record.phone || '';
      const area = record.area || record.vibhag || '';
      const amount = Number(record.amount || record.total || record.fee || 0) || 0;
      const entry = {
        archiveId: 'ARC-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        id: recId,
        category: category || listKey || 'record',
        listKey: listKey || '',
        label,
        mobile,
        area,
        amount,
        deletedAt: new Date().toISOString(),
        deletedBy: actor,
        extraMeta: extraMeta || null,
        snapshot: JSON.parse(JSON.stringify(record))
      };
      state.deletedRecordsArchive.unshift(entry);
      if (state.deletedRecordsArchive.length > 500) state.deletedRecordsArchive.length = 500;
      if (typeof markDeleted === 'function') markDeleted(recId);
    }

    function restoreRecordFromCentralArchive(archiveId) {
      if (!isAdminRole() && !isKhajindarRole()) {
        if (typeof showToast === 'function') showToast('फक्त Admin / Khajanchi Archive मधून डेटा Restore करू शकतात.', true);
        return;
      }
      ensureCentralArchiveState();
      const idx = state.deletedRecordsArchive.findIndex(x => x.archiveId === archiveId || x.id === archiveId);
      if (idx < 0) return;
      const entry = state.deletedRecordsArchive[idx];
      const snap = entry.snapshot ? JSON.parse(JSON.stringify(entry.snapshot)) : { id: entry.id, fullName: entry.label };
      const cat = entry.category;
      const listKey = entry.listKey;

      if (cat === 'memberAccounts' || listKey === 'memberAccounts') {
        if (!Array.isArray(state.memberAccounts)) state.memberAccounts = [];
        snap.status = 'approved';
        snap.restoredAt = new Date().toISOString();
        if (!state.memberAccounts.some(m => m.id === snap.id)) state.memberAccounts.unshift(snap);
        if (snap.mobile || snap.fullName) {
          if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];
          const mob = typeof normMobile10 === 'function' ? normMobile10(snap.mobile) : (snap.mobile || '');
          if (!state.memberProfiles.some(p => (mob && typeof normMobile10 === 'function' && normMobile10(p.mobile) === mob) || (p.fullName || p.name) === snap.fullName)) {
            state.memberProfiles.unshift({
              id: 'MP-' + Date.now(),
              membershipId: snap.membershipId || '',
              fullName: snap.fullName || snap.name || '-',
              name: snap.fullName || snap.name || '-',
              mobile: snap.mobile || '',
              area: snap.area || ''
            });
          }
        }
      } else if (cat === 'memberProfiles' || listKey === 'memberProfiles') {
        if (!Array.isArray(state.memberProfiles)) state.memberProfiles = [];
        if (!state.memberProfiles.some(p => p.id === snap.id)) state.memberProfiles.unshift(snap);
      } else if (cat === 'karyakartaDeposits') {
        if (!Array.isArray(state.karyakartaDeposits)) state.karyakartaDeposits = [];
        if (!state.karyakartaDeposits.some(d => d.id === snap.id)) state.karyakartaDeposits.unshift(snap);
      } else if (cat === 'expenses') {
        if (!state.budget) state.budget = {};
        if (!Array.isArray(state.budget.expenses)) state.budget.expenses = [];
        if (!state.budget.expenses.some(e => e.id === snap.id)) state.budget.expenses.unshift(snap);
      } else if (cat === 'trustGeneralTx') {
        if (!Array.isArray(state.trustGeneralTx)) state.trustGeneralTx = [];
        if (!state.trustGeneralTx.some(t => t.id === snap.id)) state.trustGeneralTx.unshift(snap);
      } else if (cat === 'bankCashLedger') {
        if (!Array.isArray(state.bankCashLedger)) state.bankCashLedger = [];
        if (!state.bankCashLedger.some(b => b.id === snap.id)) state.bankCashLedger.unshift(snap);
      } else if (cat === 'trustAssets') {
        if (!Array.isArray(state.trustAssets)) state.trustAssets = [];
        if (!state.trustAssets.some(a => a.id === snap.id)) state.trustAssets.unshift(snap);
      } else if (cat === 'meetingMinutes') {
        if (!Array.isArray(state.meetingMinutes)) state.meetingMinutes = [];
        if (!state.meetingMinutes.some(m => m.id === snap.id)) state.meetingMinutes.unshift(snap);
      } else if (cat === 'complianceReminders') {
        if (!Array.isArray(state.complianceReminders)) state.complianceReminders = [];
        if (!state.complianceReminders.some(c => c.id === snap.id)) state.complianceReminders.unshift(snap);
      } else if (listKey && Array.isArray(state[listKey])) {
        if (!state[listKey].some(r => r.id === snap.id)) state[listKey].unshift(snap);
      } else if (state.registrations && listKey && Array.isArray(state.registrations[listKey])) {
        if (!state.registrations[listKey].some(r => r.id === snap.id)) state.registrations[listKey].unshift(snap);
      }

      if (Array.isArray(state.deletedIds)) {
        state.deletedIds = state.deletedIds.filter(id => id !== entry.id);
      }
      state.deletedRecordsArchive.splice(idx, 1);
      if (typeof appendAuditLog === 'function') appendAuditLog('RESTORE', 'Archive', `Archive मधून नोंद पुन्हा System मध्ये आणली: ${entry.label} (${cat})`);
      if (typeof saveState === 'function') saveState();
      if (typeof renderAll === 'function') renderAll();
      if (typeof showToast === 'function') showToast(`✅ "${entry.label}" पुन्हा System मध्ये Restore झाला.`);
    }

    function restoreAllFromCentralArchive() {
      if (!isAdminRole() && !isKhajindarRole()) return;
      ensureCentralArchiveState();
      const list = [...state.deletedRecordsArchive];
      if (!list.length) return;
      list.forEach(item => restoreRecordFromCentralArchive(item.archiveId || item.id));
    }

    function purgeCentralArchiveEntry(archiveId) {
      if (!isAdminRole()) return;
      ensureCentralArchiveState();
      state.deletedRecordsArchive = state.deletedRecordsArchive.filter(x => x.archiveId !== archiveId && x.id !== archiveId);
      if (typeof saveState === 'function') saveState();
      if (typeof renderAll === 'function') renderAll();
      if (typeof showToast === 'function') showToast('Archive मधून नोंद कायमची काढली.');
    }

    function filterCentralArchive(inputEl) {
      const q = String(inputEl?.value || '').trim().toLowerCase();
      document.querySelectorAll('#central-archive-tbody tr[data-q]').forEach(tr => {
        const hay = tr.getAttribute('data-q') || '';
        tr.style.display = (!q || hay.includes(q)) ? '' : 'none';
      });
    }

    function renderAdminArchiveHubCard() {
      if (!isAdminRole() && !isKhajindarRole()) return '';
      ensureCentralArchiveState();
      const allArchive = [
        ...state.deletedRecordsArchive,
        ...(Array.isArray(state.deletedMemberArchive) ? state.deletedMemberArchive.map(m => ({
          archiveId: m.archiveId || m.id,
          id: m.id,
          category: 'memberAccounts',
          listKey: 'memberAccounts',
          label: m.fullName || m.membershipId || 'Member',
          mobile: m.mobile || '',
          area: m.area || '',
          deletedAt: m.deletedAt || '',
          deletedBy: m.deletedBy || 'Admin'
        })) : [])
      ];

      const rows = allArchive.length ? allArchive.map(item => {
        const hay = `${item.category || ''} ${item.label || ''} ${item.mobile || ''} ${item.area || ''} ${item.deletedBy || ''}`.toLowerCase();
        const key = esc(item.archiveId || item.id || '');
        const dt = item.deletedAt ? new Date(item.deletedAt).toLocaleString('mr-IN') : '-';
        return `
          <tr data-q="${esc(hay)}" class="border-b border-stone-200">
            <td class="px-2.5 py-2 font-mono text-[11px] text-navy font-semibold">${esc(item.category || 'record')}</td>
            <td class="px-2.5 py-2 font-semibold text-gray-900">${esc(item.label || '-')}</td>
            <td class="px-2.5 py-2 text-[11px]">${esc(item.mobile || '-')}</td>
            <td class="px-2.5 py-2 text-[11px] text-gray-600">${esc(item.deletedBy || '-')}</td>
            <td class="px-2.5 py-2 text-[11px] text-gray-500">${esc(dt)}</td>
            <td class="px-2.5 py-2 text-right whitespace-nowrap space-x-1">
              <button type="button" onclick="restoreRecordFromCentralArchive('${key}')"
                class="px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg">
                ↩ Restore
              </button>
              ${isAdminRole() ? `<button type="button" onclick="purgeCentralArchiveEntry('${key}')" class="px-2 py-1 text-[11px] font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg">✕</button>` : ''}
            </td>
          </tr>
        `;
      }).join('') : `<tr><td colspan="6" class="px-4 py-6 text-center text-gray-500">Archive मध्ये सध्या कोणताही Delete झालेला डेटा नाही.</td></tr>`;

      return `
        <section class="rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-4 sm:p-5 space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-base font-bold text-navy">🗄️ Admin Archive Hub (Deleted Data Recovery: ${allArchive.length})</h3>
              <p class="text-xs text-gray-600">कार्यकर्ता किंवा कोणीही Delete केलेला डेटा (Members, Registrations, Deposits, Expenses, Audit) इथे येतो; Admin / Khajanchi येथून पुन्हा System मध्ये आणू शकतात.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <input type="text" placeholder="नाव / प्रकार / मोबाईल शोधा..." oninput="filterCentralArchive(this)"
                class="px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-lg" />
              ${allArchive.length ? `<button type="button" onclick="restoreAllFromCentralArchive()" class="px-3 py-1.5 text-xs font-bold text-white bg-navy hover:bg-navy-light rounded-lg">↩ सर्व Restore करा</button>` : ''}
            </div>
          </div>
          <div class="overflow-x-auto rounded-xl border border-stone-200 bg-white">
            <table class="w-full text-left text-xs">
              <thead>
                <tr class="bg-stone-100 text-gray-700">
                  <th class="px-2.5 py-2">प्रकार</th>
                  <th class="px-2.5 py-2">नाव / तपशील</th>
                  <th class="px-2.5 py-2">मोबाईल</th>
                  <th class="px-2.5 py-2">Deleted By</th>
                  <th class="px-2.5 py-2">वेळ</th>
                  <th class="px-2.5 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody id="central-archive-tbody">${rows}</tbody>
            </table>
          </div>
        </section>
      `;
    }

    function renderPage6ArchiveTab() {
      return `<div class="space-y-4">${renderAdminArchiveHubCard()}</div>`;
    }

    // Hook central archive into existing delete functions safely
    (function hookDeleteFunctionsToArchive() {
      if (typeof deleteApprovedMemberLinkedById === 'function') {
        const _origDelMem = deleteApprovedMemberLinkedById;
        window.deleteApprovedMemberLinkedById = function(id) {
          const m = (state.memberAccounts || []).find(x => x.id === id);
          if (m) archiveDeletedRecord('memberAccounts', m, 'memberAccounts');
          return _origDelMem.apply(this, arguments);
        };
      }
      if (typeof deleteKaryakartaDeposit === 'function') {
        const _origDelDep = deleteKaryakartaDeposit;
        window.deleteKaryakartaDeposit = function(depId, kName) {
          const d = (state.karyakartaDeposits || []).find(x => x.id === depId);
          if (d) archiveDeletedRecord('karyakartaDeposits', d, 'karyakartaDeposits');
          return _origDelDep.apply(this, arguments);
        };
      }
      if (typeof deleteTrustGeneralTx === 'function') {
        const _orig = deleteTrustGeneralTx;
        window.deleteTrustGeneralTx = function(id) {
          const t = (state.trustGeneralTx || []).find(x => x.id === id);
          if (t) archiveDeletedRecord('trustGeneralTx', t, 'trustGeneralTx');
          return _orig.apply(this, arguments);
        };
      }
      if (typeof deleteBankCashEntry === 'function') {
        const _orig = deleteBankCashEntry;
        window.deleteBankCashEntry = function(id) {
          const b = (state.bankCashLedger || []).find(x => x.id === id);
          if (b) archiveDeletedRecord('bankCashLedger', b, 'bankCashLedger');
          return _orig.apply(this, arguments);
        };
      }
      if (typeof deleteTrustAsset === 'function') {
        const _orig = deleteTrustAsset;
        window.deleteTrustAsset = function(id) {
          const a = (state.trustAssets || []).find(x => x.id === id);
          if (a) archiveDeletedRecord('trustAssets', a, 'trustAssets');
          return _orig.apply(this, arguments);
        };
      }
      if (typeof deleteMeetingMinute === 'function') {
        const _orig = deleteMeetingMinute;
        window.deleteMeetingMinute = function(id) {
          const m = (state.meetingMinutes || []).find(x => x.id === id);
          if (m) archiveDeletedRecord('meetingMinutes', m, 'meetingMinutes');
          return _orig.apply(this, arguments);
        };
      }
      if (typeof deleteComplianceReminder === 'function') {
        const _orig = deleteComplianceReminder;
        window.deleteComplianceReminder = function(id) {
          const c = (state.complianceReminders || []).find(x => x.id === id);
          if (c) archiveDeletedRecord('complianceReminders', c, 'complianceReminders');
          return _orig.apply(this, arguments);
        };
      }
    })();

    (function ensureArchiveVisibleInDOM() {
      if (typeof renderAll === 'function') {
        const _origAll = renderAll;
        window.renderAll = function() {
          const res = _origAll.apply(this, arguments);
          try {
            const pc = document.getElementById('page-container');
            if (pc && (state.currentPage === 1 || state.currentPage === 6) && (isAdminRole() || isKhajindarRole())) {
              if (!pc.querySelector('#central-archive-tbody') && typeof renderAdminArchiveHubCard === 'function') {
                const wrap = document.createElement('div');
                wrap.className = 'mt-6';
                wrap.innerHTML = renderAdminArchiveHubCard();
                pc.appendChild(wrap);
              }
            }
          } catch (_) {}
          return res;
        };
      }
    })();

    // ==================== INITIALIZE ====================
    window.addEventListener('DOMContentLoaded', () => {
      applyOfficialLogos();
      ensureAllPassCodes();
      updateCountdown();
      selectLoginRole('member');
      backToRoleGrid();
      applyLoginVisibility();
      if (userSession.loggedIn) {
        renderAll();
        setTimeout(() => syncWithGoogleDrive(true), 500);
      } else {
        // Auto-pull latest Firebase data on login screen for new mobiles
        fetchLatestFromDriveBeforeCreate().catch(() => {});
      }
    });
