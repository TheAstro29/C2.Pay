/* C2-Pay · ระบบเบิกจ่าย C2 Tech — frontend
 * รอบที่ 1 (2 พ.ย. 2569): เข้าระบบด้วยบัญชี C2-Calendar · สิทธิ์ C2-Pay · ตั้งค่า · เลขบัญชี (ผู้ดูแลเลขบัญชีคนเดียว) · โหมดทดลองใช้
 * ข้อมูลทั้งหมดผ่าน Cloud Function "payApi" (codebase pay) ในโปรเจกต์ c2-calendar-c088f — หน้าเว็บไม่อ่าน/เขียน Firestore ตรง
 */
(() => {
'use strict';

// ===== Firebase (โปรเจกต์เดียวกับ C2-Calendar) =====
const firebaseConfig = {
  apiKey: "AIzaSyBjJLodAV1hkgaxxmgzvccMVAIW5S8hbqw",
  authDomain: "c2-calendar-c088f.firebaseapp.com",
  projectId: "c2-calendar-c088f",
  storageBucket: "c2-calendar-c088f.firebasestorage.app",
  messagingSenderId: "366484323689",
  appId: "1:366484323689:web:cce308b7968a77db3791f8"
};
firebase.initializeApp(firebaseConfig);
const FN = firebase.app().functions('asia-southeast1');
const TOKEN_KEY = 'c2pay_token';
const VERSION = 'v1.4.0';
/** หน้าแอปไม่เลื่อนทั้งหน้า (เลื่อนเฉพาะในกล่อง) — แต่ html/body ที่ overflow:hidden ยังถูกเลื่อนได้จาก focus()/scrollIntoView
 * หรือคีย์บอร์ดบนจอ (PC จอสัมผัส) ทำให้ทั้งหน้าขยับขึ้นแล้วเห็นแถบขาวด้านล่าง → ดึงกลับที่เดิมทุกครั้ง */
(function lockPageScroll() {
  const fix = () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); const se = document.scrollingElement; if (se && se.scrollTop) se.scrollTop = 0; if (document.body && document.body.scrollTop) document.body.scrollTop = 0; };
  window.addEventListener('scroll', fix, { passive: true });
  document.addEventListener('scroll', (e) => { if (e.target === document || e.target === document.body || e.target === document.documentElement) fix(); }, { capture: true, passive: true });
  window.addEventListener('resize', fix); document.addEventListener('focusout', () => setTimeout(fix, 60));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => setTimeout(fix, 60));
})();

// ===== helpers =====
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ms = (n, st = '') => `<span class="ms" ${st}>${n}</span>`;
const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const dtTime = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear() + 543} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const ROLE_LABEL = { admin: 'Admin · ดูแลเงิน', ceo: 'CEO · อนุมัติใบเสนอ', user: 'User · ขอเบิกของตัวเอง', guest: 'Guest · ดูสรุปอย่างเดียว', none: 'ไม่มีสิทธิ์' };
const ROLE_SHORT = { admin: 'Admin', ceo: 'CEO', user: 'User', guest: 'Guest', none: 'ไม่มีสิทธิ์' };
const CLEAR_PHRASE = 'ล้างข้อมูล C2-Pay';

function deviceInfo() {
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const os = /iPhone|iPod/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : '';
  return { type: isMobile ? 'mobile' : 'desktop', label: [os, 'C2-Pay'].filter(Boolean).join(' · ') };
}
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } };
const setToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } };

function errMsg(e) {
  const m = (e && e.message) || 'เกิดข้อผิดพลาด';
  if (/internal|INTERNAL/.test(m) && !/[ก-๙]/.test(m)) return 'เชื่อมต่อระบบไม่ได้ ลองใหม่อีกครั้ง';
  return m;
}
async function api(action, data = {}) {
  try {
    if (ST.waNext && Object.prototype.hasOwnProperty.call(data, 'password')) { data = { ...data, webauthn: ST.waNext }; ST.waNext = null; }
    const r = await FN.httpsCallable('payApi')({ ...data, action, token: getToken() });
    return r.data;
  } catch (e) {
    if (e && e.code === 'functions/unauthenticated') { setToken(null); showLogin(errMsg(e)); throw Object.assign(new Error(errMsg(e)), { silent: true }); }
    throw new Error(errMsg(e));
  }
}

let toastT;
function toast(msg, icon = 'check_circle') {
  const t = $('#toast'); $('#toastTxt').textContent = msg; t.querySelector('.ms').textContent = icon;
  t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200);
}
function fail(e) { if (e && e.silent) return; toast(errMsg(e), 'error'); }
/** ปุ่มกำลังทำงาน */
async function busy(btn, fn) {
  if (btn) { btn.disabled = true; btn.dataset.html = btn.innerHTML; btn.innerHTML = `<span class="spin"></span>${btn.textContent.trim()}`; }
  try { return await fn(); } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = btn.dataset.html; } }
}

// ===== ตรวจช่องที่ต้องกรอก =====
/** list: [[selector|element, ชื่อช่อง, test?]] · test(value, el) คืนข้อความผิด หรือ '' ถ้าผ่าน · ไม่ใส่ test = ห้ามว่าง */
function need(list) {
  document.querySelectorAll('#view .bad, #drawer .bad').forEach((x) => { x.classList.remove('bad'); x.removeAttribute('aria-invalid'); });
  document.querySelectorAll('.ferr').forEach((x) => x.remove());
  const miss = [];
  for (const [sel, label, test] of list) {
    const el = typeof sel === 'string' ? $(sel) : sel; if (!el) continue;
    const v = el.type === 'file' ? (el.files.length ? 'x' : '') : String(el.value || '').trim();
    const msg = test ? test(v, el) : v ? '' : (el.type === 'file' ? 'แนบไฟล์' : el.tagName === 'SELECT' ? 'เลือกรายการ' : 'กรอกช่องนี้');
    if (msg) miss.push([el, label, msg]);
  }
  if (!miss.length) return true;
  miss.forEach(([el, , msg]) => { el.classList.add('bad'); el.setAttribute('aria-invalid', 'true'); const sm = document.createElement('small'); sm.className = 'ferr'; sm.textContent = msg; (el.closest('.field') || el.parentNode).appendChild(sm); });
  miss[0][0].focus(); if (miss[0][0].scrollIntoView) miss[0][0].scrollIntoView({ block: 'center', behavior: 'smooth' });
  toast(`กรอกข้อมูลไม่ครบ: ${miss.map((m) => m[1]).join(', ')}`, 'error');
  return false;
}
const vAcc = (v) => !v ? 'ใส่เลขบัญชี' : !/^[0-9][0-9\- ]*[0-9]$/.test(v) || v.replace(/\D/g, '').length < 10 || v.replace(/\D/g, '').length > 15 ? 'ตัวเลข 10–15 หลัก (ใส่ขีดได้)' : '';
const vMoney = (v) => !v ? 'ใส่ยอดเงิน' : !(Number(v) > 0) ? 'ยอดต้องมากกว่า 0' : '';
const vMoney0 = (v) => v === '' ? 'ใส่ยอดเงิน' : !(Number(v) >= 0) ? 'ยอดต้องไม่ติดลบ' : '';
const vFileOk = (v, el) => { const f = el.files && el.files[0]; if (!f) return ''; if (!/^image\/|application\/pdf/.test(f.type) && !/\.(heic|heif)$/i.test(f.name)) return 'แนบได้เฉพาะรูปหรือ PDF'; if (/heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)) return 'ไฟล์ HEIC ของ iPhone เปิดไม่ได้ · ถ่ายภาพหน้าจอ หรือตั้งกล้องเป็น "เข้ากันได้มากที่สุด"'; return ''; };
const vSlip = (v, el) => !v ? 'แนบสลิป' : vFileOk(v, el);
document.addEventListener('input', (e) => { const el = e.target; if (el.classList && el.classList.contains('bad')) { el.classList.remove('bad'); el.removeAttribute('aria-invalid'); (el.closest('.field') || el.parentNode).querySelector('.ferr')?.remove(); } }, true);
document.addEventListener('change', (e) => { const el = e.target; if (el.classList && el.classList.contains('bad')) { el.classList.remove('bad'); el.removeAttribute('aria-invalid'); (el.closest('.field') || el.parentNode).querySelector('.ferr')?.remove(); } }, true);

// ===== state =====
const ST = {
  me: null, settings: null, trialMode: true, custodianName: '',
  view: 'home', setTab: 'general',
  members: null, bankLog: null, audit: null,
  bankEdit: null,        // accountId | 'company' | null
  draft: null,           // ตั้งค่าทั่วไปที่กำลังแก้
  wiz: { step: 1, scope: 'A', counts: null, dl: { json: false, xlsx: false }, phraseOk: false, pwOk: false, countdown: 0 },
};
const isAdmin = () => ST.me && ST.me.role === 'admin';
const isCeo = () => ST.me && ST.me.role === 'ceo';
const isCust = () => ST.me && ST.me.isCustodian && isAdmin();

// ===== auth screens =====
const authEl = () => $('#auth');
const AUTH_SCENE = `<svg class="lg-scene" viewBox="0 0 360 230" aria-hidden="true"><path class="lr" d="M30 200 C 90 200, 80 120, 160 130 S 250 60, 330 70" fill="none" stroke="rgba(255,255,255,.4)" stroke-width="3" stroke-dasharray="2 10" stroke-linecap="round"/><g transform="translate(30 196)"><path d="M0-22c-6 0-10 4.5-10 10 0 7 10 16 10 16s10-9 10-16c0-5.5-4-10-10-10z" fill="#D2DCD8"/><circle cy="-12" r="3.6" fill="#3F654D"/></g><g transform="translate(160 126)"><path d="M0-22c-6 0-10 4.5-10 10 0 7 10 16 10 16s10-9 10-16c0-5.5-4-10-10-10z" fill="#D2DCD8"/><circle cy="-12" r="3.6" fill="#3F654D"/></g><g transform="translate(330 66)"><path d="M0-22c-6 0-10 4.5-10 10 0 7 10 16 10 16s10-9 10-16c0-5.5-4-10-10-10z" fill="#E9C46A"/><circle cy="-12" r="3.6" fill="#3F654D"/></g><g transform="translate(212 92) rotate(-18)"><g class="lt"><path d="M2 8h26v14H2z" fill="#fff"/><path d="M28 10h9l7 7v5H28z" fill="#fff"/><path d="M31 12h5l4.5 4.5H31z" fill="#7FA08C"/><circle cx="11" cy="23" r="4.6" fill="#1F3428"/><circle cx="35" cy="23" r="4.6" fill="#1F3428"/><circle cx="11" cy="23" r="1.8" fill="#D2DCD8"/><circle cx="35" cy="23" r="1.8" fill="#D2DCD8"/></g></g><image href="img/icon-512.png" x="130" y="150" width="70" height="70" class="lw"/><g transform="translate(240 170)"><g class="lc a"><circle r="13" fill="#E9C46A"/><circle r="10.0" fill="none" stroke="#C9A23F" stroke-width="1.6"/><text y="4.9" text-anchor="middle" font-family="Chakra Petch,sans-serif" font-weight="700" font-size="14.0" fill="#8A6A1E">฿</text></g></g><g transform="translate(268 192)"><g class="lc b"><circle r="10" fill="#E9C46A"/><circle r="7.7" fill="none" stroke="#C9A23F" stroke-width="1.6"/><text y="3.8" text-anchor="middle" font-family="Chakra Petch,sans-serif" font-weight="700" font-size="10.8" fill="#8A6A1E">฿</text></g></g><g transform="translate(96 98)"><g class="lc c"><circle r="11" fill="#E9C46A"/><circle r="8.5" fill="none" stroke="#C9A23F" stroke-width="1.6"/><text y="4.2" text-anchor="middle" font-family="Chakra Petch,sans-serif" font-weight="700" font-size="11.9" fill="#8A6A1E">฿</text></g></g></svg>`;
function showAuth(html) { const a = authEl(); a.hidden = false; a.className = 'auth lg3'; a.innerHTML = `<div class="lg-top">${AUTH_SCENE}<b>C2-Pay</b><small>ระบบเบิกจ่าย C2TECH</small></div><div class="card lg-sheet">${html}<img class="lg-co" src="img/logo.png" alt="C2TECH"></div>`; $('#stage').hidden = true; }

const authBrand = () => `<div class="brand"><img class="ic" src="img/icon-192.png" alt=""><div><b>C2-Pay</b><small>ระบบเบิกจ่าย · <img src="img/logo.png" alt="C2TECH"></small></div></div>`;
function showLogin(msg = '') {
  showAuth(`<h2>เข้าสู่ระบบ</h2>
    <div class="lg-chip">${ms('link')}<span>ใช้<b>ชื่อผู้ใช้และรหัสผ่านเดียวกับ C2-Calendar</b></span></div>
    <form id="loginForm" style="display:flex;flex-direction:column;gap:10px" novalidate>
      <div class="field"><label for="lg-u">ชื่อผู้ใช้</label><input class="inp" id="lg-u" autocomplete="username" autocapitalize="none" required></div>
      <div class="field"><label for="lg-p">รหัสผ่าน</label><input class="inp" id="lg-p" type="password" autocomplete="current-password" required></div>
      <div class="err" id="lg-err" role="alert">${esc(msg)}</div>
      <button class="btn pri block" id="lg-btn" style="height:44px" type="submit">${ms('login')}เข้าสู่ระบบ</button>
    </form>
    <button class="btn ghost block lg-tv" type="button" data-act="tvPair">${ms('tv')}ใช้เป็นจอแสดงผล (TV)</button>
    <p style="font-size:12.5px;margin:0;color:var(--sub)">ลืมรหัสผ่านหรือบัญชีถูกล็อก ติดต่อ Admin ของ C2-Calendar · เข้าระบบครั้งเดียวใช้ได้ 30 วัน</p>`);
  $('#lg-u').focus();
  $('#loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const u = $('#lg-u').value.trim(), p = $('#lg-p').value;
    if (!u || !p) { $('#lg-err').textContent = 'กรอกชื่อผู้ใช้และรหัสผ่าน'; return; }
    await busy($('#lg-btn'), async () => {
      try {
        const r = (await FN.httpsCallable('login')({ username: u, password: p, device: deviceInfo() })).data;
        if (!r || !r.success) { $('#lg-err').textContent = (r && r.message) || 'เข้าสู่ระบบไม่สำเร็จ'; return; }
        setToken(r.token); await boot();
      } catch (e) { $('#lg-err').textContent = errMsg(e); }
    });
  });
}

async function logout() {
  const pt = pLS.get(); if (pt) { try { await api('pushUnregister', { ptoken: pt }); } catch (e) {} pLS.set(''); try { await firebase.messaging().deleteToken(); } catch (e) {} }
  ST.push = null; ST.bell = null;
  const t = getToken(); setToken(null);
  try { if (t) await FN.httpsCallable('logoutSession')({ token: t }); } catch (e) { /* ไม่เป็นไร */ }
  ST.me = null; stopTV(); showLogin();
}

function showNoPerm() {
  showAuth(`
    <div style="width:52px;height:52px;border-radius:50%;background:var(--warn-bg);color:var(--warn);display:grid;place-items:center">${ms('lock_person')}</div>
    <h2 style="font-size:20px">ยังไม่ได้รับสิทธิ์ใช้ C2-Pay</h2>
    <p style="margin:0;color:var(--sub)">บัญชี <b>${esc(ST.me.name)}</b> เข้าสู่ระบบได้แล้ว แต่ยังไม่มีสิทธิ์ในระบบเบิกจ่าย ติดต่อ Admin ของ C2-Pay เพื่อขอสิทธิ์</p>
    <button class="btn block" data-act="logout">${ms('logout')}ออกจากระบบ</button>`);
}

function showSetup() {
  if (!ST.canSetup) {
    showAuth(`<h2 style="font-size:20px">C2-Pay ยังไม่พร้อมใช้งาน</h2>
      <p style="margin:0;color:var(--sub)">รอ admin ของ C2-Calendar ตั้งค่าเริ่มต้น C2-Pay ก่อน แล้วค่อยเข้าใหม่</p>
      <button class="btn block" data-act="logout">${ms('logout')}ออกจากระบบ</button>`);
    return;
  }
  showAuth(`<h2 style="font-size:20px">ตั้งค่าเริ่มต้น C2-Pay</h2>
    <p style="margin:0;color:var(--sub)">ยังไม่มีใครตั้งค่า C2-Pay · ถ้ากดยืนยัน <b>${esc(ST.me.name)}</b> จะเป็น <b>Admin</b> และ <b>ผู้ดูแลเลขบัญชี</b> คนแรก (ส่งต่อสิทธิ์ให้คนอื่นได้ภายหลัง)</p>
    <ul style="margin:0;padding-left:20px;color:var(--sub);font-size:13.5px"><li>เริ่มใน <b>โหมดทดลองใช้</b> (ล้างข้อมูลได้)</li><li>อัตราเริ่มต้น: เบี้ยเลี้ยง 200 · ที่พัก 600 · 10 กม./ลิตร</li><li>บัญชีบริษัท: กสิกรไทย 201-1-96656-2 · สำรองจ่าย 014-9-36362-4</li></ul>
    <div class="field"><label for="su-p">ยืนยันรหัสผ่านของคุณ</label><input class="inp" id="su-p" type="password" autocomplete="current-password"></div>
    <div class="err" id="su-err" role="alert"></div>
    <button class="btn pri block" data-act="setupInit" style="height:44px">${ms('rocket_launch')}ตั้งค่าเริ่มต้นและเข้าใช้งาน</button>
    <button class="btn ghost block" data-act="logout">ออกจากระบบ</button>`);
}

// ===== หน้าโหลด (splash) · แสดงอย่างน้อย SPLASH_MIN_MS แล้วค่อยจางหาย =====
const SPLASH_MIN_MS = Number(new URLSearchParams(location.search).get('splash')) || 2800; // ?splash=ms ใช้ทดสอบ
let splashGone = false;
const splashMsg = (t) => { const m = $('#spMsg'); if (m) m.textContent = t; };
async function splashOff() {
  if (splashGone) return; splashGone = true;
  const el = $('#splash'); if (!el) return;
  const wait = SPLASH_MIN_MS - performance.now(); // นับจากเริ่มเปิดหน้า
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  el.classList.add('out'); setTimeout(() => el.remove(), 500);
}

async function boot() {
  try { await bootInner(); } finally { splashOff(); }
}
async function bootInner() {
  if (!getToken()) { if (getD()) { startTV('display'); return; } showLogin(); return; }
  if (splashGone) { authEl().hidden = false; authEl().className = 'auth'; authEl().innerHTML = `<div class="loading"><div class="spin"></div><span>กำลังโหลด…</span></div>`; }
  else splashMsg('กำลังโหลดข้อมูลของคุณ…');
  let r;
  try { r = await api('me'); } catch (e) { if (!e.silent) showLogin(errMsg(e)); return; }
  ST.me = r.me; ST.settings = r.settings; ST.trialMode = r.trialMode; ST.custodianName = r.custodianName; ST.canSetup = r.canSetup;
  if (r.setupNeeded) { showSetup(); return; }
  if (ST.me.role === 'none') { showNoPerm(); return; }
  if (ST.me.role === 'guest') { startTV('session'); return; }
  waInit().then(() => { if (ST.view === 'profile') render(); });
  if (isCeo() && !ST.apv) loadApv();
  authEl().hidden = true; $('#stage').hidden = false;
  if (!isAdmin() && ST.view === 'settings') ST.view = 'home';
  render();
  if (/[?&](open|apv|view)=/.test(location.search)) deepLink(location.href);
}

// ===== navigation =====
// เมนู: ['#', 'หัวหมวด'] = หัวข้อกลุ่ม · ['@new'...] = ปุ่มเด่นด้านบน
const NAV_ADMIN = [
  ['@new', 'add', 'สร้างใบใหม่'], ['home', 'dashboard', 'ภาพรวม'],
  ['#', 'งานเบิก-เคลียร์'], ['claims', 'receipt_long', 'ใบเบิก'], ['inbox', 'inbox', 'คำขอจากทีมงาน'], ['clear', 'fact_check', 'เคลียร์เงิน'],
  ['#', 'การเงิน'], ['payq', 'approval', 'ขออนุมัติโอน'], ['pc', 'savings', 'เงินสำรองจ่าย'], ['ledger', 'menu_book', 'สมุดค่าใช้จ่าย'], ['report', 'monitoring', 'รายงาน'],
  ['#', 'ระบบ'], ['settings', 'settings', 'ตั้งค่า'], ['profile', 'person', 'โปรไฟล์'],
];
const NAV_CEO = [['home', 'dashboard', 'ภาพรวม'], ['#', 'รอ CEO'], ['ceoq', 'verified', 'รออนุมัติ'],
  ['#', 'ดูข้อมูล'], ['claims', 'receipt_long', 'ใบเบิก'], ['payq', 'history', 'ประวัติใบเสนอ'], ['pc', 'savings', 'เงินสำรองจ่าย'], ['ledger', 'menu_book', 'สมุดค่าใช้จ่าย'], ['report', 'monitoring', 'รายงาน'],
  ['#', 'บัญชี'], ['tvView', 'tv', 'หน้าจอสรุป (TV)'], ['profile', 'person', 'โปรไฟล์']];
const NAV_USER = [['@req', 'add_road', 'ขอเบิกค่าเดินทาง'], ['home', 'luggage', 'ทริปของฉัน'], ['#', 'บัญชี'], ['profile', 'person', 'โปรไฟล์']];
const navAll = () => isAdmin() ? NAV_ADMIN : isCeo() ? NAV_CEO : NAV_USER;
const nav = () => navAll().filter((n) => n[0] !== '#').map((n) => n[0][0] === '@' ? [n[0].slice(1), n[1], n[2]] : n);
const TITLES = { ceoq: 'รอ CEO อนุมัติ', home: 'ภาพรวม', settings: 'ตั้งค่า', profile: 'โปรไฟล์', claims: 'ใบเบิก', inbox: 'คำขอจากทีมงาน', clear: 'เคลียร์เงิน', payq: 'ขออนุมัติโอน (ใบเสนอ CEO)', pc: 'เงินสำรองจ่าย', req: 'ขอเบิกค่าเดินทาง', clr: 'เคลียร์เงินทริป', new: 'สร้างใบใหม่', ledger: 'สมุดค่าใช้จ่าย', adv: 'เคลียร์เงินทดรอง', more: 'เพิ่มเติม', report: 'รายงาน' };

function renderNav() {
  const L = (ST.trv && ST.trv.list) || [];
  const bd = { inbox: L.filter((d) => d.status === 'submitted' || d.status === 'clearSub' || d.status === 'pending').length, clear: L.filter((d) => d.status === 'open').length, payq: L.filter(waitingPay).length };
  const late = L.some((d) => ['late', 'warn'].includes((clearState(d) || {}).lv));
  const ceoN = ST.apv ? ST.apv.batches.filter((x) => x.status === 'ceo').length : 0;
  const badge = (k) => k === 'more' && isAdmin() && bd.payq ? '<span class="badge"></span>' : k === 'ceoq' && isCeo() && ceoN ? `<span class="badge red">${ceoN}</span>` : isAdmin() && bd[k] ? `<span class="badge ${k === 'inbox' || (k === 'clear' && late) ? 'red' : ''}">${bd[k]}</span>` : k === 'settings' && ST.trialMode && isCust() ? '<span class="badge">ทดลอง</span>' : '';
  $('#sidenav').innerHTML = navAll().map(([k, i, l, soon]) => k === '#' ? `<div class="ngrp" role="presentation"><span>${i}</span></div>`
    : k[0] === '@' ? `<button class="newbtn fx-hover ${ST.view === k.slice(1) ? 'on' : ''}" data-act="go" data-v="${k.slice(1)}" title="${l}">${ms(i)}<span class="lbl">${l}</span></button>`
    : `<button class="nitem ${ST.view === k ? 'on' : ''} ${soon ? 'soon' : ''}" data-act="${k === 'tvView' ? 'tvView' : 'go'}" data-v="${k}" title="${l}${soon ? ' (เร็วๆ นี้)' : ''}">${ms(i)}<span class="lbl">${l}</span>${badge(k)}</button>`).join('');
  const b = isAdmin() ? [['home', 'dashboard', 'ภาพรวม'], ['inbox', 'inbox', 'คำขอ'], ['new', 'add', 'สร้าง'], ['clear', 'fact_check', 'เคลียร์'], ['more', 'more_horiz', 'เพิ่มเติม']]
    : isCeo() ? [['home', 'dashboard', 'ภาพรวม'], ['ceoq', 'verified', 'รออนุมัติ'], ['claims', 'receipt_long', 'ใบเบิก'], ['report', 'monitoring', 'รายงาน'], ['more', 'more_horiz', 'เพิ่มเติม']]
    : [['home', 'luggage', 'ทริปของฉัน'], ['req', 'add', 'ขอเบิก'], ['profile', 'person', 'โปรไฟล์']];
  $('#bnav').innerHTML = b.map(([k, i, l]) => `<button class="${k === 'req' || k === 'new' ? 'plus' : ''} ${ST.view === k ? 'on' : ''}" data-act="${k === 'more' ? 'more' : 'go'}" data-v="${k}">${ms(i)}<span>${l}</span>${badge(k)}</button>`).join('');
  $('#bnav').style.gridTemplateColumns = `repeat(${b.length}, 1fr)`;
  $('#sidefoot').innerHTML = `<div style="display:flex;align-items:center;gap:8px">${ms('account_circle')}<span>${esc(ST.me.username || ST.me.name)} · ${ROLE_SHORT[ST.me.role]}</span></div><div style="margin-top:4px">${VERSION}</div>`;
}

function render() {
  if (!ST.me) return;
  // รอบ 12b: จำหน้าที่เคยเปิด ไว้ให้ปุ่ม Back ย้อนกลับ (ไม่จำตอนย้อนเอง)
  if (ST.navLast && ST.navLast !== ST.view && !ST.navBack) { (ST.navStack = ST.navStack || []).push(ST.navLast); if (ST.navStack.length > 30) ST.navStack.shift(); }
  ST.navBack = false; ST.navLast = ST.view;
  renderNav();
  $('#ttl').textContent = TITLES[ST.view] || '';
  if (!ST.bell) { ST.bell = { unread: 0, items: [], prefs: {} }; setTimeout(bellPoll, 0); }
  $('#acts').innerHTML = `${bellOk() ? `<button class="btn sm ghost bellb" data-act="bell" aria-label="การแจ้งเตือน" title="การแจ้งเตือน">${ms('notifications')}<span class="badge red" id="bellN" ${ST.bell.unread ? '' : 'hidden'}>${ST.bell.unread > 99 ? '99+' : ST.bell.unread}</span></button>` : ''}${IN_FRAME ? `<button class="btn sm ghost" data-act="openTab" title="เปิด C2-Pay ในแท็บใหม่ (พิมพ์และดาวน์โหลดไฟล์ได้เต็มที่)">${ms('open_in_new')}<span class="pc-only">เปิดในแท็บใหม่</span></button>` : ''}<button class="btn sm ghost" data-act="refresh" title="โหลดข้อมูลใหม่">${ms('refresh')}<span class="pc-only">โหลดใหม่</span></button>`;
  if (!isAdmin() && !isCeo()) $('#ttl').textContent = ST.view === 'home' ? 'ทริปของฉัน' : $('#ttl').textContent;
  const V = { ceoq: vCeoq, settings: vSettings, profile: vProfile, claims: vClaims, inbox: vInbox, clear: vClearList, payq: vPayq, pc: vPc, req: vReq, clr: vClr, more: vMore, new: vNew, ledger: vLedger, adv: vAdv, report: vReport };
  const v = (V[ST.view] || (isAdmin() || isCeo() ? vDash : vMyTrips))();
  if (ST.view === 'req') $('#ttl').textContent = ST.form && ST.form.extNo ? `ต่อทริป ${ST.form.extNo}` : ST.form && ST.form.editNo ? `แก้ไข ${ST.form.editNo}` : 'ขอเบิกค่าเดินทาง';
  $('#view').innerHTML = v;
  afterRender();
}

function trialBanner() {
  if (!ST.trialMode) return '';
  return `<div class="pwbox warn">${ms('science')}<span><b>ช่วงทดลองใช้</b> · ข้อมูลในช่วงนี้อาจถูกล้างก่อนเริ่มใช้งานจริง</span></div>`;
}

// ===== views =====
// ----- โหมดสี: ตามเครื่อง / สว่าง / มืด (จำไว้ในเครื่องนี้) -----
const getTheme = () => { try { return localStorage.getItem('c2pay_theme') || 'auto'; } catch (e) { return 'auto'; } };
function setTheme(t) {
  try { if (t === 'auto') localStorage.removeItem('c2pay_theme'); else localStorage.setItem('c2pay_theme', t); } catch (e) { /* ไม่เป็นไร */ }
  if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
}
const themeBox = () => { const t = getTheme(); return `<div class="thm-seg" role="group" aria-label="โหมดสี">${[['auto', 'brightness_auto', 'ตามเครื่อง'], ['light', 'light_mode', 'สว่าง'], ['dark', 'dark_mode', 'มืด']].map(([k, i, l]) => `<button class="${t === k ? 'on' : ''}" data-act="setTheme" data-v="${k}" aria-pressed="${t === k}">${ms(i)}${l}</button>`).join('')}</div>`; };

function vMore() {
  if (!ST.apv && (isAdmin() || isCeo())) loadApv();
  const me = ST.me, L = (ST.trv && ST.trv.list) || [], A = ST.apv;
  const waitN = L.filter(waitingPay).length;
  const ceoN = A ? A.batches.filter((b) => b.status === 'ceo').length : 0;
  const mon = todayTH().slice(0, 7), paidM = A ? A.batches.filter((b) => b.status === 'paid' && String(b.paidAt || '').slice(0, 7) === mon).length : null;
  const pcb = ST.trv && ST.trv.pcBalance != null ? `คงเหลือ <span class="num">${fmt(ST.trv.pcBalance)}</span>` : 'ยอดคงเหลือ · ตรวจนับ';
  const pcLow = ST.trv && ST.settings && ST.trv.pcBalance < set().lowAlert;
  const tile = (act, v, ic, l, sub, badge, tone) => `<button class="mtile" data-act="${act}" ${v ? `data-v="${v}"` : ''}><span class="mi ${tone || ''}">${ms(ic)}</span><b>${l}</b><small>${sub}</small>${badge ? `<span class="badge ${badge[1] || ''}">${badge[0]}</span>` : ''}</button>`;
  const sec = (t, tiles) => `<div class="msec">${t}</div><div class="mtiles">${tiles}</div>`;
  const head = `<button class="mme" data-act="go" data-v="profile"><span class="av">${esc((me.name || '?').slice(0, 1))}</span><span class="mmt"><b>${esc(me.name)}</b><small><span class="pill p-closed">${ROLE_SHORT[me.role]}</span>${me.isCustodian && isAdmin() ? ' · ผู้ดูแลเลขบัญชี' : isCeo() ? ' · อนุมัติใบเสนอ' : ''}</small></span>${ms('chevron_right')}</button>`;
  let body;
  if (isCeo()) {
    body = sec('ดูข้อมูล', tile('go', 'payq', 'history', 'ประวัติใบเสนอ', paidM != null ? `โอนแล้วเดือนนี้ ${paidM} ใบ` : 'ใบเสนอทั้งหมด') + tile('go', 'pc', 'savings', 'เงินสำรองจ่าย', pcb, null, pcLow ? 'bad' : '')
      + tile('go', 'ledger', 'menu_book', 'สมุดค่าใช้จ่าย', 'รายการที่ลงบัญชีแล้ว') + tile('tvView', '', 'tv', 'หน้าจอสรุป (TV)', 'เปิดเต็มจอ'));
  } else {
    body = sec('การเงิน', tile('go', 'payq', 'approval', 'ขออนุมัติโอน', `รอเข้าใบเสนอ ${waitN}${A ? ` · รอ CEO ${ceoN}` : ''}`, waitN ? [waitN, ''] : null) + tile('go', 'pc', 'savings', 'เงินสำรองจ่าย', pcb, null, pcLow ? 'bad' : '')
      + tile('go', 'ledger', 'menu_book', 'สมุดค่าใช้จ่าย', 'รายการที่ลงบัญชีแล้ว') + tile('go', 'report', 'monitoring', 'รายงาน', `${monTH(mon)} · ส่งออก Excel`))
      + sec('เอกสาร', tile('go', 'claims', 'receipt_long', 'ใบเบิกทั้งหมด', `${L.length} ใบ · ค้นหา · กรองสถานะ`) + tile('tvView', '', 'tv', 'หน้าจอสรุป (TV)', 'ดูตัวอย่าง'))
      + `<div class="msec">ระบบ</div><button class="mrow" data-act="go" data-v="settings">${ms('settings')}<span>ตั้งค่า<small>อัตรา · รถ · ผู้ใช้ · จอแสดงผล</small></span>${ST.trialMode && isCust() ? '<span class="badge">ทดลอง</span>' : ''}${ms('chevron_right')}</button>`;
  }
  return `<div class="mmore">${head}${body}<div class="msec">โหมดสี</div>${themeBox()}<button class="mout" data-act="logout">${ms('logout')}ออกจากระบบ</button><div class="mfoot">C2-Pay · ${VERSION}</div></div>`;
}
function vProfile() {
  const me = ST.me;
  return `<div class="grid g2"><div class="card"><h3>${ms('person')}ข้อมูลของฉัน</h3>
      <dl class="kv"><dt>ชื่อ</dt><dd>${esc(me.name)}</dd><dt>ชื่อผู้ใช้</dt><dd class="num">${esc(me.username)}</dd>
      <dt>สิทธิ์ C2-Pay</dt><dd>${ROLE_LABEL[me.role]}${me.isCustodian ? ' · ผู้ดูแลเลขบัญชี' : ''}</dd><dt>C2-Calendar</dt><dd>${esc(me.calRole)}</dd>
      <dt>บัญชีรับเงิน</dt><dd>${me.bank ? `${esc(me.bank.bank)} <span class="num">${esc(me.bank.no)}</span><br><span style="color:var(--sub);font-size:12.5px">ชื่อบัญชี ${esc(me.bank.name)} · แก้ล่าสุด ${dtTime(me.bank.changedAt)}</span>` : 'ยังไม่มี'}</dd></dl>
      <p class="formula" style="margin:10px 0 0">${ms('lock', 'style="font-size:15px;vertical-align:-3px"')} เลขบัญชีเพิ่ม/แก้ได้โดยผู้ดูแลเลขบัญชีเท่านั้น (${esc(ST.custodianName)}) · เปลี่ยนรหัสผ่านที่ C2-Calendar</p></div>
    ${waCard()}${pushCard()}<div class="card"><h3>${ms('contrast')}โหมดสี</h3>${themeBox()}</div><div class="card"><h3>${ms('logout')}ออกจากระบบ</h3><p style="margin:0 0 10px;color:var(--sub)">ออกจาก C2-Pay บนอุปกรณ์นี้ (C2-Calendar ไม่ถูกออกจากระบบ)</p><button class="btn" data-act="logout">${ms('logout')}ออกจากระบบ</button></div></div>`;
}

// ---------- settings ----------
function vSettings() {
  const tabs = [['general', 'tune', 'ทั่วไป'], ['users', 'group', 'ผู้ใช้ · บัญชี'], ['display', 'tv', 'จอแสดงผล'], ['history', 'history', 'ประวัติ']];
  if (ST.trialMode && isCust()) tabs.push(['trial', 'science', 'ทดลอง']);
  if (!tabs.some((t) => t[0] === ST.setTab)) ST.setTab = 'general';
  const t = `<div class="tabs" role="tablist">${tabs.map(([k, i, l]) => `<button role="tab" class="${ST.setTab === k ? 'on' : ''}" data-act="setTab" data-v="${k}" ${k === 'trial' ? 'style="color:var(--bad)"' : ''}>${ms(i)}${l}</button>`).join('')}</div>`;
  if (ST.setTab === 'users') return t + vUsers();
  if (ST.setTab === 'history') return t + vHistory();
  if (ST.setTab === 'display') return t + vDisplays();
  if (ST.setTab === 'trial') return t + vTrial();
  return t + `<div class="gen-acc">${vGeneral()}</div>`;
}

// ----- ตั้งค่า → ทั่วไป: หดเป็นหมวด (หัวหมวดสรุปค่าปัจจุบัน) + แถบบันทึกลอย -----
function genSummary(key) {
  const D = ST.draft || {}, s = D.settings || {}, S = ST.settings;
  const V = D.vehicles || [], ev = V.filter((v) => v.car === 'ev').length;
  return ({
    local_gas_station: `น้ำมัน ${s.kmPerL} กม./ลิตร · ${s.fuelPrice} บาท · ไฟฟ้า ${s.kmPerKwh ?? 6} กม./kWh · ${s.evPrice ?? 8} บาท · เบี้ยเลี้ยง ${fmt(s.allowance)} · ที่พัก ${fmt(s.hotel)}`,
    garage: V.length ? `${V.length} คัน · ไฟฟ้า ${ev} · น้ำมัน ${V.length - ev}` : 'ยังไม่มีรถ',
    alarm: `ครบกำหนด ${s.clearDue} · เตือน ${s.clearWarn} · เกิน ${s.clearMax} วัน`,
    category: `${(D.cats || []).length} หมวด`,
    store: `${(D.customers || []).length} แห่ง · เริ่มที่ ${(D.home && D.home.name) || ''}`,
    account_balance: `${S.settings.bankName} · ${S.settings.accCo}`,
    map: S.hasGmaps ? 'ตั้งคีย์แล้ว' : 'ยังไม่ตั้งคีย์ · ใช้ OSRM',
    person_add: `staff → ${ROLE_SHORT[(D.defaults || {}).staff] || '-'} · ceo → ${ROLE_SHORT[(D.defaults || {}).ceo] || '-'}`,
  })[key] || '';
}
function genAccordion() {
  const root = document.querySelector('#view .gen-acc'); if (!root) return;
  const open = ST.accOpen || (ST.accOpen = new Set());
  root.querySelectorAll('.stack > .card').forEach((card) => {
    if (card.classList.contains('acc')) return;
    const h = card.querySelector(':scope > h3'); if (!h) return;
    const key = (h.querySelector('.ms') || {}).textContent || '';
    card.classList.add('acc'); card.dataset.acc = key;
    const body = document.createElement('div'); body.className = 'acc-b';
    [...card.childNodes].filter((n) => n !== h).forEach((n) => body.appendChild(n));
    const sum = genSummary(key);
    const r = h.querySelector('.r');
    h.outerHTML = `<button type="button" class="acc-h" data-acc-t="${esc(key)}" aria-expanded="${open.has(key)}"><span class="acc-i">${ms(key)}</span><span class="acc-tt"><b>${esc([...h.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim())}</b>${sum ? `<small>${esc(sum)}</small>` : ''}</span>${r ? `<span class="acc-r">${r.innerHTML}</span>` : ''}${ms('expand_more', 'class="acc-x"')}</button>`;
    card.appendChild(body); card.classList.toggle('open', open.has(key));
  });
  updSaveBar();
}
function genDirty() {
  const D = ST.draft, S = ST.settings; if (!D) return 0;
  let n = 0; const o = S.settings || {};
  Object.keys(D.settings || {}).forEach((k) => { if (String(D.settings[k]) !== String(o[k])) n++; });
  [['cats', S.cats], ['customers', S.customers], ['home', S.home], ['defaults', S.defaults], ['vehicles', S.vehicles || []]].forEach(([k, v]) => { if (JSON.stringify(D[k]) !== JSON.stringify(v)) n++; });
  if (D.gmapsKey) n++; if (D.orsKey) n++;
  return n;
}
function updSaveBar() { const b = $('#saveBar'); if (!b) return; const n = genDirty(); b.hidden = !n; const t = $('#sbN'); if (t) t.textContent = n ? `แก้แล้ว ${n} หมวด/ค่า` : ''; }
document.addEventListener('click', (e) => {
  const h = e.target.closest('.acc-h'); if (!h) return;
  const card = h.closest('.acc'), key = card.dataset.acc, open = ST.accOpen || (ST.accOpen = new Set());
  const on = !card.classList.contains('open'); card.classList.toggle('open', on); h.setAttribute('aria-expanded', String(on));
  if (on) open.add(key); else open.delete(key);
});
document.addEventListener('input', () => { if (ST.view === 'settings' && ST.setTab === 'general') setTimeout(updSaveBar, 0); });
document.addEventListener('change', () => { if (ST.view === 'settings' && ST.setTab === 'general') setTimeout(updSaveBar, 0); });

function vGeneral() {
  const S = ST.settings; if (!ST.draft) ST.draft = JSON.parse(JSON.stringify({ settings: S.settings, cats: S.cats, customers: S.customers, home: S.home, defaults: S.defaults, vehicles: S.vehicles || [] }));
  const D = ST.draft, s = D.settings;
  const f = (k, lab, hint) => `<div class="field"><label for="s-${k}">${lab}</label><input class="inp num" type="number" inputmode="decimal" id="s-${k}" data-set="${k}" value="${esc(s[k])}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  const roleSel = (k) => `<select class="sel" id="df-${k}" data-def="${k}">${['user', 'ceo', 'none'].map((r) => `<option value="${r}" ${D.defaults[k] === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>`;
  const company = `<div class="card"><h3>${ms('account_balance')}บัญชีบริษัท<span class="r">${isCust() ? '' : ms('lock', 'style="font-size:16px"') + ' ผู้ดูแลเลขบัญชีแก้ได้คนเดียว'}</span></h3>
      <div class="lines"><div><span>ธนาคาร</span><b>${esc(S.settings.bankName)}</b></div><div><span>บัญชีบริษัท (ใช้ในใบรับเงิน)</span><b class="num">${esc(S.settings.accCo)}</b></div><div><span>บัญชีเงินสำรองจ่าย</span><b class="num">${esc(S.settings.accAdv)}</b></div></div>
      ${isCust() ? (ST.bankEdit === 'company' ? bankForm('company') : `<button class="btn sm" style="margin-top:10px" data-act="bankEdit" data-v="company">${ms('edit')}แก้บัญชีบริษัท</button>`) : ''}</div>`;
  const cust = D.customers.map((c, i) => `<div class="custrow"><input class="inp ll" aria-label="ชื่อลูกค้า" data-cust="${i}" data-k="name" value="${esc(c.name)}">
      <span style="display:flex;gap:6px"><input class="inp num" style="width:96px" aria-label="ละติจูด" placeholder="lat" data-cust="${i}" data-k="lat" value="${c.lat ?? ''}"><input class="inp num" style="width:96px" aria-label="ลองจิจูด" placeholder="lng" data-cust="${i}" data-k="lng" value="${c.lng ?? ''}"></span>
      <button class="btn sm ghost" data-act="custDel" data-v="${i}" aria-label="ลบ ${esc(c.name)}">${ms('delete')}</button></div>`).join('');
  return `<div class="grid g2"><div class="stack">
      <div class="card"><h3>${ms('local_gas_station')}อัตราค่าเดินทาง</h3><div class="fgrid">
        <div class="fsub full">${ms('local_gas_station')}รถน้ำมัน</div>${f('kmPerL', 'อัตราสิ้นเปลือง (กม./ลิตร)')}${f('fuelPrice', 'ราคาน้ำมันตั้งต้น (บาท/ลิตร)', 'แก้ได้ในแต่ละใบ')}
        <div class="fsub full">${ms('ev_station')}รถไฟฟ้า</div>${f('kmPerKwh', 'รถไฟฟ้าวิ่งได้ (กม./kWh)')}${f('evPrice', 'ค่าไฟชาร์จนอกบริษัท (บาท/kWh)', 'แก้ได้ในแต่ละใบ')}
        ${f('evFreeKm', 'แนะนำ "ไม่เบิก" เมื่อรถไฟฟ้าวิ่งไม่เกิน (กม.)', 'ใส่ 0 = ไม่แนะนำ · ผู้ขอเปลี่ยนเองได้')}<div class="fsub full">${ms('payments')}เบี้ยเลี้ยง · ที่พัก · เงินสำรองจ่าย</div>
        ${f('allowance', 'เบี้ยเลี้ยง (บาท/คน/วัน)')}${f('hotel', 'ที่พัก (บาท/ห้อง/คืน)', 'ขอเกินได้รายทริป · Admin อนุมัติ')}
        ${f('hotelWarn', 'เตือนที่พักเกิน (บาท/ห้อง/คืน)', 'เกินยอดนี้ขึ้นสีแดง')}${f('lowAlert', 'เตือนเงินสำรองจ่ายต่ำกว่า (บาท)')}<div class="field full"><label class="swt" for="s-topupCeo"><input type="checkbox" role="switch" id="s-topupCeo" data-setb="topupCeo" ${s.topupCeo !== false ? 'checked' : ''}><span class="swt-ui" aria-hidden="true"></span><span><b>ส่วนต่างหลังเคลียร์ต้องผ่าน CEO</b><small>${s.topupCeo !== false ? 'เปิด · ใช้เพดานด้านล่าง (0 = ผ่าน CEO ทุกรายการ)' : 'ปิด · จ่ายเพิ่มทุกยอดไม่ต้องผ่าน CEO (เงินสำรองจ่าย = จ่ายทันที · โอน = ไปที่ COO เลย)'}</small></span></label></div>
        ${s.topupCeo !== false ? f('topupNoCeo', 'ไม่ต้องเสนอ CEO ถ้าส่วนต่างไม่เกิน (บาท/ใบ)', '0 = ผ่าน CEO ทุกรายการ') : ''}</div></div>
      ${vehCard(D)}
      <div class="card"><h3>${ms('alarm')}กำหนดเคลียร์เงิน (นับจากวันจบทริป)</h3><div class="fgrid">
        ${f('clearDue', 'ครบกำหนด (วัน)', 'เตือนผู้เดินทาง')}${f('clearWarn', 'เตือนซ้ำ (วัน)', 'ขึ้นในรายการใกล้เกินกำหนด')}${f('clearMax', 'เกินกำหนด (วัน)', 'ป้ายแดง · แจ้ง Admin')}</div></div>
      <div class="card"><h3>${ms('category')}หมวดค่าใช้จ่าย<span class="r">${D.cats.length}</span></h3>
        <div class="chips">${D.cats.map((c, i) => `<span class="chip">${esc(c)}<button class="btn sm ghost" style="height:20px;padding:0 2px" data-act="catDel" data-v="${i}" aria-label="ลบหมวด ${esc(c)}">${ms('close', 'style="font-size:16px"')}</button></span>`).join('')}</div>
        <div style="display:flex;gap:8px;margin-top:10px"><input class="inp" id="cat-new" placeholder="เพิ่มหมวดใหม่" style="flex:1"><button class="btn sm" data-act="catAdd">${ms('add')}เพิ่ม</button></div></div>
      <div class="card"><h3>${ms('store')}ลูกค้า / สถานที่<span class="r">${D.customers.length}</span></h3>
        ${S.hasGmaps ? `<div class="field" style="margin-bottom:10px;position:relative"><label for="cust-q">เพิ่มลูกค้าจาก Google Maps (ได้พิกัดอัตโนมัติ)</label><input class="inp" id="cust-q" placeholder="พิมพ์ชื่อโรงสี / สถานที่" autocomplete="off" role="combobox" aria-controls="ta-cust" aria-expanded="false"><div class="ta" id="ta-cust" role="listbox" hidden></div></div>` : ''}
        <p class="formula" style="margin:0 0 8px">พิกัด (lat, lng) ใช้คำนวณระยะทาง · คัดลอกจาก Google Maps (คลิกขวาที่จุด → ตัวเลขแรก) · เว้นว่างได้ แล้วกรอกระยะทางเองในใบเบิก</p>
        <div class="custrow"><input class="inp ll" aria-label="จุดเริ่มต้น" data-home="name" value="${esc(D.home.name)}"><span style="display:flex;gap:6px"><input class="inp num" style="width:96px" aria-label="ละติจูดจุดเริ่มต้น" placeholder="lat" data-home="lat" value="${D.home.lat ?? ''}"><input class="inp num" style="width:96px" aria-label="ลองจิจูดจุดเริ่มต้น" placeholder="lng" data-home="lng" value="${D.home.lng ?? ''}"></span><span class="pill p-closed">จุดเริ่มต้น</span></div>
        ${cust}
        <button class="btn sm" style="margin-top:10px" data-act="custAdd">${ms('add')}เพิ่มลูกค้า</button></div>
    </div><div class="stack">
      ${company}
      <div class="card"><h3>${ms('map')}Google Maps API<span class="r">${S.hasGmaps ? '<span class="pill p-closed">ตั้งคีย์แล้ว</span>' : '<span class="pill p-pending">ยังไม่ตั้ง</span>'}</span></h3>
        <div class="field"><label for="s-gm">API key (Places API New + Routes API)</label><input class="inp" id="s-gm" type="password" autocomplete="off" data-gm="1" value="${esc(D.gmapsKey || '')}" placeholder="${S.hasGmaps ? 'ตั้งไว้แล้ว · ใส่ใหม่เพื่อเปลี่ยน' : 'วางคีย์จาก Google Cloud'}"></div>
        ${S.hasGmaps ? (ST.gmu ? `<div class="lines" style="margin-top:8px"><div><span>ค้นหาสถานที่ เดือนนี้</span><b class="num">${fmtN(ST.gmu.ac)} / ${fmtN(ST.gmu.cap)}</b></div><div><span>ดึงพิกัด เดือนนี้</span><b class="num">${fmtN(ST.gmu.details)} / ${fmtN(ST.gmu.cap)}</b></div><div><span>คำนวณเส้นทาง เดือนนี้</span><b class="num">${fmtN(ST.gmu.routes)} / ${fmtN(ST.gmu.cap)}</b></div><div><span>จัดลำดับเส้นทาง เดือนนี้</span><b class="num">${fmtN(ST.gmu.opt)} / ${fmtN(ST.gmu.optCap)}</b></div></div>` : (loadGmu(), '<div class="loading" style="padding:10px"><div class="spin"></div></div>')) : ''}
        <p class="formula" style="margin:8px 0 0">ระบบหยุดเรียก Google เมื่อถึง 9,000 ครั้ง/เดือน/บริการ (ฟรี 10,000) แล้วใช้ OSRM หรือกรอกระยะเองแทน · ไม่มีคีย์ = ใช้ OSRM</p>
        <details style="margin-top:8px"><summary style="cursor:pointer;color:var(--sub);font-size:13px">คีย์ OpenRouteService (ไม่ต้องใส่)</summary><div class="field" style="margin-top:6px"><label for="s-ors">API key</label><input class="inp" id="s-ors" type="password" autocomplete="off" data-ors="1" value="${esc(D.orsKey || '')}" placeholder="${S.hasOrs ? 'ตั้งไว้แล้ว' : 'ไม่บังคับ'}"></div></details></div>
      <div class="card"><h3>${ms('person_add')}สิทธิ์เริ่มต้นของบัญชีใหม่</h3><p class="formula" style="margin:0 0 8px">คนใหม่ใน C2-Calendar ได้สิทธิ์ตามนี้ทันที · Admin ของ C2-Pay ต้องตั้งเองรายคนเสมอ</p>
        <div class="fgrid" style="grid-template-columns:1fr"><div class="field"><label for="df-staff">staff ใน C2-Calendar</label>${roleSel('staff')}</div><div class="field"><label for="df-ceo">ceo ใน C2-Calendar</label>${roleSel('ceo')}</div><div class="field"><label for="df-admin">admin ใน C2-Calendar</label>${roleSel('admin')}</div></div></div>
    </div></div><div class="savebar" id="saveBar" hidden>${ms('save')}<span class="sb-t">บันทึกการแก้ไข<small id="sbN"></small></span><button class="btn ghost sm" data-act="resetDraft">ยกเลิก</button><button class="btn sm sb-go" data-act="saveSettings">${ms('check')}บันทึก</button></div>`;
}

function bankForm(target, m) {
  const S = ST.settings, isCo = target === 'company';
  const cur = isCo ? null : (m && m.bank) || null;
  const bankSel = (id, v) => `<select class="sel" id="${id}">${S.banks.map((b) => `<option ${b === v ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>`;
  return `<div class="bankform"><b style="display:flex;gap:6px;align-items:center">${ms('account_balance')}${isCo ? 'แก้บัญชีบริษัท' : `${cur ? 'แก้' : 'เพิ่ม'}เลขบัญชีรับโอน · ${esc(m.name)}`}</b>
    <div class="fgrid" style="margin-top:10px">
      ${isCo ? `<div class="field"><label for="bk-bank">ธนาคาร</label>${bankSel('bk-bank', S.settings.bankName)}</div>
        <div class="field"><label for="bk-co">บัญชีบริษัท</label><input class="inp num" id="bk-co" inputmode="numeric" value="${esc(S.settings.accCo)}"></div>
        <div class="field"><label for="bk-adv">บัญชีเงินสำรองจ่าย</label><input class="inp num" id="bk-adv" inputmode="numeric" value="${esc(S.settings.accAdv)}"></div>`
      : `<div class="field"><label for="bk-bank">ธนาคาร</label>${bankSel('bk-bank', cur ? cur.bank : 'กสิกรไทย')}</div>
        <div class="field"><label for="bk-no">เลขที่บัญชี</label><input class="inp num" id="bk-no" inputmode="numeric" autocomplete="off" value="${esc(cur ? cur.no : '')}" placeholder="xxx-x-xxxxx-x"></div>
        <div class="field"><label for="bk-name">ชื่อบัญชี (ต้องตรงกับชื่อพนักงาน)</label><input class="inp" id="bk-name" value="${esc(cur ? cur.name : m.name)}"></div>
        <div class="field"><label for="bk-file">แนบสำเนาหน้าสมุดบัญชี (แนะนำ)</label><input class="inp" id="bk-file" type="file" accept="image/*,application/pdf" style="padding-top:6px"></div>`}
      <div class="field"><label for="bk-why">เหตุผล</label><input class="inp" id="bk-why" placeholder="${isCo ? 'เช่น ตรวจเลขบัญชีกับสมุดบัญชีแล้ว' : 'เช่น พนักงานแจ้งเปลี่ยนธนาคาร'}"></div>
      <div class="field"><label for="bk-pw">ยืนยันรหัสผ่านของคุณ</label><input class="inp" id="bk-pw" type="password" autocomplete="current-password"></div>
    </div>
    <p class="formula" style="margin:10px 0 0">หลังบันทึก: ${isCo ? 'บันทึกประวัติที่ลบไม่ได้' : 'แจ้งเจ้าของบัญชีทันที · บันทึกประวัติที่ลบไม่ได้ · การโอนครั้งแรกหลังเปลี่ยนต้องยืนยันกับเจ้าตัว และพิมพ์หมายเหตุในใบเสนอ CEO'}</p>
    <div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri sm" data-act="bankSave" data-v="${esc(target)}">${ms('check')}บันทึกเลขบัญชี</button><button class="btn ghost sm" data-act="bankCancel">ยกเลิก</button></div></div>`;
}

function vUsers() {
  if (!ST.members) { loadMembers(); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const admins = ST.members.filter((m) => m.role === 'admin');
  const sel = (m) => `<select class="sel" aria-label="สิทธิ์ C2-Pay ของ ${esc(m.name)}" data-role="${m.id}">${['admin', 'ceo', 'user', 'guest', 'none'].map((r) => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>`;
  const bankLine = (m) => {
    if (m.role !== 'user' && m.role !== 'admin' && !m.bank) return '';
    if (!m.bank) return `${m.role === 'user' ? '<span class="pill p-over">ยังไม่มีบัญชีรับโอน</span>' : ''}${isCust() ? `<button class="btn sm" data-act="bankEdit" data-v="${m.id}">${ms('add')}เพิ่มเลขบัญชี</button>` : ''}`;
    return `<span class="meta">${ms('account_balance', 'style="font-size:16px;vertical-align:-3px"')} ${esc(m.bank.bank)} <span class="num">${esc(m.bank.no)}</span></span>${m.bank.changedAt ? `<span class="pill p-pending">แก้ล่าสุด ${dtTime(m.bank.changedAt).split(' ').slice(0, 3).join(' ')}</span>` : ''}${isCust() ? `<button class="btn sm" data-act="bankEdit" data-v="${m.id}">${ms('edit')}แก้เลขบัญชี</button>${m.bank.file ? `<button class="btn sm ghost" data-act="fileView" data-v="${esc(m.bank.file.path)}">${ms('image')}สำเนา</button>` : ''}` : `<span class="meta">${ms('lock', 'style="font-size:15px;vertical-align:-3px"')}แก้ได้เฉพาะผู้ดูแลเลขบัญชี</span>`}`;
  };
  const row = (m) => `<div class="urow ug">
      <span class="av">${esc((m.name || '?').slice(0, 1))}</span>
      <span class="who"><b>${esc(m.name)}${m.id === ST.me.id ? ' (คุณ)' : ''}</b><small class="num">${esc(m.username)} · C2-Calendar: ${esc(m.calRole)}</small>
        <span class="uchips">${m.isCustodian ? `<span class="pill p-closed">${ms('key', 'style="font-size:15px"')}ผู้ดูแลเลขบัญชี</span>` : ''}${m.isNew ? '<span class="pill p-open">ใหม่จาก C2-Calendar</span>' : ''}<span class="meta">${m.set ? 'ตั้งเอง' : 'สิทธิ์ตามค่าเริ่มต้น'}</span>${bankLine(m)}</span></span>
      ${sel(m)}</div>${ST.bankEdit === m.id ? bankForm(m.id, m) : ''}`;
  const custCard = `<div class="card"><h3>${ms('key')}ผู้ดูแลเลขบัญชี</h3><div class="lines"><div><span>ผู้ดูแลตอนนี้</span><b>${esc(ST.custodianName)}</b></div><div><span>มีได้</span><b>1 คนเท่านั้น</b></div></div>
      ${isCust() ? `<div class="fgrid" style="grid-template-columns:1fr;margin-top:10px"><div class="field"><label for="ho-to">ส่งต่อสิทธิ์ให้ (ต้องเป็น Admin ของ C2-Pay)</label><select class="sel" id="ho-to"><option value="">— เลือก —</option>${admins.filter((a) => a.id !== ST.me.id).map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="ho-pw">ยืนยันรหัสผ่านของคุณ</label><input class="inp" id="ho-pw" type="password" autocomplete="current-password"></div></div>
        <button class="btn sm" style="margin-top:10px" data-act="handover">${ms('swap_horiz')}ส่งต่อสิทธิ์</button><p class="formula" style="margin:6px 0 0">ส่งต่อแล้วคุณจะแก้เลขบัญชีไม่ได้อีก</p>` : ''}</div>`;
  return `<div class="pwbox soft">${ms(isCust() ? 'key' : 'link')}<span>บัญชีผู้ใช้และรหัสผ่านใช้ร่วมกับ <b>C2-Calendar</b> · เพิ่มคน รีเซ็ตรหัส หรือปิดบัญชี ทำที่ C2-Calendar${isCust() ? ' · คุณคือ <b>ผู้ดูแลเลขบัญชี</b>' : ' · เลขบัญชีแสดงแบบปิดบางส่วน'}</span></div>
    <div class="grid g2" style="margin-top:12px"><div class="card"><h3>${ms('group')}สิทธิ์ใน C2-Pay<span class="r">${ST.members.filter((m) => m.role !== 'none').length} จาก ${ST.members.length} บัญชี</span></h3><div class="ulist">${ST.members.map(row).join('')}</div></div>
    <div class="stack">${custCard}
      <div class="card"><h3>${ms('shield_person')}สิทธิ์ใน C2-Pay</h3><div class="lines">
        <div><span><b>Admin</b><br><span class="f">สร้าง/อนุมัติ/จ่าย/เคลียร์ เงินสำรองจ่าย ตั้งค่า และตั้งสิทธิ์</span></span></div>
        <div><span><b>CEO</b><br><span class="f">ดูได้ทุกหน้า · อนุมัติ/ไม่อนุมัติใบเสนอผ่านแอป (ยืนยันรหัสผ่าน) · ไม่ทำรายการเงินอื่น</span></span></div>
        <div><span><b>Guest</b><br><span class="f">เห็นเฉพาะหน้าจอสรุปการเงิน (เหมาะกับจอทีวี) · ทำรายการใดๆ ไม่ได้</span></span></div>
        <div><span><b>User</b><br><span class="f">ขอเบิกและเคลียร์ทริปของตัวเอง · ต้องมีบัญชีรับโอน</span></span></div>
        <div><span><b>ไม่มีสิทธิ์</b><br><span class="f">เข้าระบบได้ แต่เห็นข้อความให้ติดต่อ Admin</span></span></div></div></div></div></div>`;
}

function fitPrint() { const pv = $('#printv'); if (pv) pv.style.setProperty('--pz', String(Math.min(1, (window.innerWidth - 32) / 794))); }
window.addEventListener('resize', fitPrint);

function vHistory() {
  if (!ST.bankLog) { loadHistory(); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const T = { setup: 'ตั้งค่าเริ่มต้น C2-Pay', role: 'เปลี่ยนสิทธิ์', handover: 'ส่งต่อสิทธิ์ผู้ดูแลเลขบัญชี', trialClear: 'ล้างข้อมูลช่วงทดลอง', trialEnd: 'ปิดโหมดทดลอง · เริ่มใช้งานจริง', trvDelete: 'ลบใบเบิก (โหมดทดลอง)', apvCeoApp: 'CEO อนุมัติใบเสนอผ่านแอป', apvCeoReject: 'CEO ไม่อนุมัติใบเสนอทั้งใบ', dispPair: 'จับคู่จอแสดงผล', dispRevoke: 'ยกเลิกจอแสดงผล' };
  const ad = (x) => x.type === 'role' ? `${esc(x.detail.name)} → ${ROLE_SHORT[x.detail.role] || ''}` : x.type === 'handover' ? `ให้ ${esc(x.detail.toName)}` : x.type === 'trialClear' ? `แบบ ${esc(x.detail.scope)}` : x.type === 'trvDelete' ? `${esc(x.detail.no)} · ${esc(x.detail.title)} · ${esc(x.detail.staffName)}` : '';
  return `<div class="grid g2"><div class="card"><h3>${ms('history')}ประวัติการแก้เลขบัญชี<span class="r">ลบไม่ได้</span></h3><div class="lines">
      ${ST.bankLog.length ? ST.bankLog.map((x) => `<div><span><b>${esc(x.targetName)}</b>${x.self ? ' <span class="pill p-pending">แก้บัญชีตัวเอง</span>' : ''}<br><span class="f">${x.from ? `${esc(x.from)} → ` : 'เพิ่มครั้งแรก '}${esc(x.to)}<br>โดย ${esc(x.byName)} · ${dtTime(x.at)} · "${esc(x.reason)}"</span></span>${x.file ? `<button class="btn sm ghost" data-act="fileView" data-v="${esc(x.file)}">${ms('image')}</button>` : ''}</div>`).join('') : '<div class="empty">ยังไม่มีประวัติ</div>'}</div></div>
    <div class="card"><h3>${ms('manage_history')}ประวัติระบบ</h3><div class="lines">
      ${ST.audit.length ? ST.audit.map((x) => `<div><span><b>${esc(T[x.type] || x.type)}</b> ${ad(x)}<br><span class="f">โดย ${esc(x.byName)} · ${dtTime(x.at)}</span></span></div>`).join('') : '<div class="empty">ยังไม่มีประวัติ</div>'}</div></div></div>`;
}

// ---------- trial ----------
const COUNT_LABELS = [['pay_docs', 'ใบเบิก (TRV/ADV/RMB)'], ['pay_expenses', 'ค่าใช้จ่ายบริษัท (EXP)'], ['pay_pc', 'สมุดเงินสำรองจ่าย'], ['pay_payq', 'รายการรอจ่าย/รอโอน'], ['pay_batches', 'ใบเสนอ CEO'], ['pay_vouchers', 'ใบสำคัญ RV/PV/CL'], ['storageFiles', 'ไฟล์แนบ (ใบเสร็จ สลิป สแกน)']];
function vTrial() {
  const W = ST.wiz;
  if (!W.counts) { loadCounts(); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const c = W.counts;
  const money = COUNT_LABELS.reduce((t, [k]) => t + (k === 'storageFiles' ? 0 : c[k] || 0), 0);
  const steps = ['เลือกสิ่งที่จะลบ', 'ดาวน์โหลดสำรอง', 'ยืนยันและลบ'];
  const stepper = `<div class="wsteps">${steps.map((t, i) => `<span class="pill ${i + 1 === W.step ? 'now' : i + 1 < W.step ? 'done' : ''}">${i + 1 < W.step ? ms('check', 'style="font-size:15px"') : (i + 1) + '.'} ${t}</span>`).join('')}</div>`;
  const top = `<div class="pwbox warn">${ms('science')}<span><b>ช่วงทดลองใช้</b> · เมนูนี้เห็นเฉพาะผู้ดูแลเลขบัญชี · เมื่อเริ่มใช้งานจริง กด "ปิดโหมดทดลอง" แล้วเมนูนี้จะหายไปถาวร</span></div>`;
  const keepA = ['ตั้งค่าทั่วไป (อัตรา บัญชีบริษัท หมวด ลูกค้า)', 'สิทธิ์ผู้ใช้ C2-Pay', 'เลขบัญชีรับโอนของทุกคน และประวัติการแก้'];
  let body;
  if (W.step === 1) {
    body = `<div class="grid g2"><label class="card scope ${W.scope === 'A' ? 'on' : ''}"><h3><input type="radio" name="scope" value="A" data-scope="A" ${W.scope === 'A' ? 'checked' : ''}> แบบ A · ลบเฉพาะรายการเงิน</h3>
        <div class="lines">${COUNT_LABELS.map(([k, t]) => `<div><span>${t}</span><b class="num" style="color:${c[k] ? 'var(--bad)' : 'var(--sub)'}">ลบ ${c[k] || 0}</b></div>`).join('')}</div>
        <p class="formula" style="margin:10px 0 4px">เก็บไว้</p><div class="lines">${keepA.map((t) => `<div><span>${t}</span><b style="color:var(--good)">เก็บไว้</b></div>`).join('')}</div>
        <p class="formula" style="margin:8px 0 0">เลขเอกสารเริ่มนับใหม่จาก 001</p></label>
      <label class="card scope ${W.scope === 'B' ? 'on' : ''}"><h3><input type="radio" name="scope" value="B" data-scope="B" ${W.scope === 'B' ? 'checked' : ''}> แบบ B · ล้างทุกอย่างของ C2-Pay</h3>
        <div class="lines"><div><span>ทุกอย่างในแบบ A</span><b style="color:var(--bad)">ลบ</b></div>${keepA.map((t) => `<div><span>${t}</span><b style="color:var(--bad)">ลบ / กลับค่าเริ่มต้น</b></div>`).join('')}<div><span>ประวัติระบบ (ใครลบ เมื่อไร)</span><b style="color:var(--good)">เก็บไว้</b></div></div>
        <p class="formula" style="margin:10px 0 0">บัญชี login ของ C2-Calendar <b>ไม่ถูกลบ</b> · คุณยังเป็น Admin และผู้ดูแลเลขบัญชีต่อ · คนอื่นกลับเป็นสิทธิ์ตามค่าเริ่มต้น</p></label></div>
      <div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn pri" data-act="wizStep" data-v="2">ถัดไป ${ms('arrow_forward')}</button></div>
      <div class="card" style="margin-top:14px"><h3>${ms('rocket_launch')}เริ่มใช้งานจริง</h3><p style="margin:0 0 10px;color:var(--sub)">ปิดโหมดทดลอง: เมนูล้างข้อมูลจะหายไปถาวร เปิดกลับได้โดยผู้พัฒนาเท่านั้น</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end"><div class="field" style="min-width:200px"><label for="te-pw">ยืนยันรหัสผ่านของคุณ</label><input class="inp" id="te-pw" type="password" autocomplete="current-password"></div><button class="btn" data-act="trialEnd">${ms('lock')}ปิดโหมดทดลอง</button></div></div>`;
  } else if (W.step === 2) {
    const d = (k, name) => `<div><span class="num">${name}</span>${W.dl[k] ? `<span class="pill p-closed">${ms('check', 'style="font-size:15px"')}ดาวน์โหลดแล้ว</span>` : `<button class="btn sm" data-act="dl" data-v="${k}">${ms('download')}ดาวน์โหลด</button>`}</div>`;
    const day = new Date().toISOString().slice(0, 10);
    body = `<div class="card" style="max-width:660px"><h3>${ms('download')}ดาวน์โหลดไฟล์สำรองก่อนลบ</h3>
        <p style="margin:0 0 10px;color:var(--sub)">Excel ไว้เปิดดู และไฟล์ JSON ไว้กู้คืน ถ้าลบผิดส่งไฟล์ JSON ให้ผู้พัฒนากู้คืนได้ · ไฟล์มีเลขบัญชีเต็ม เก็บให้ปลอดภัย</p>
        <div class="lines">${d('xlsx', `C2-Pay-backup-${day}.xlsx`)}${d('json', `C2-Pay-backup-${day}.json`)}</div>
        <p class="formula" style="margin:10px 0 0">ไปขั้นถัดไปได้เมื่อดาวน์โหลดครบทั้ง 2 ไฟล์ · ต้องลบภายใน 30 นาทีหลังสำรอง · รูปใบเสร็จไม่รวมในไฟล์สำรอง</p>
        <div style="display:flex;justify-content:space-between;margin-top:12px"><button class="btn ghost" data-act="wizStep" data-v="1">${ms('arrow_back')}ย้อนกลับ</button><button class="btn pri" data-act="wizStep" data-v="3" ${W.dl.json && W.dl.xlsx ? '' : 'disabled'}>ถัดไป ${ms('arrow_forward')}</button></div></div>`;
  } else {
    const what = W.scope === 'A' ? `รายการเงิน <b>${money} รายการ</b> และไฟล์แนบ <b>${c.storageFiles || 0} ไฟล์</b>` : `รายการเงิน <b>${money} รายการ</b> ไฟล์แนบ <b>${c.storageFiles || 0} ไฟล์</b> ตั้งค่า สิทธิ์ และเลขบัญชีทั้งหมด`;
    body = `<div class="card" style="max-width:660px;border:2px solid var(--bad)"><h3 style="color:var(--bad)">${ms('delete_forever')}ยืนยันการล้างข้อมูล · แบบ ${W.scope}</h3>
        <div class="pwbox bad">${ms('warning')}<span>จะลบ${what} ถาวร · ทุกคนที่เปิดแอปอยู่จะเห็นข้อมูลว่างเมื่อโหลดใหม่</span></div>
        <div class="field" style="margin-top:12px"><label for="cf-t">พิมพ์ <b>${CLEAR_PHRASE}</b> เพื่อยืนยัน</label><input class="inp" id="cf-t" autocomplete="off"></div>
        <div class="field" style="margin-top:10px"><label for="cf-p">รหัสผ่านของคุณ</label><input class="inp" id="cf-p" type="password" autocomplete="current-password"></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;gap:10px;flex-wrap:wrap"><button class="btn ghost" data-act="wizStep" data-v="2">${ms('arrow_back')}ย้อนกลับ</button>
          <button class="btn danger" id="cf-go" data-act="trialClear" disabled>${ms('timer')}พิมพ์ข้อความและรหัสผ่านก่อน</button></div>
        <p class="formula" style="margin:12px 0 0">หลังลบ: บันทึกในประวัติระบบว่าใครลบ เมื่อไร แบบไหน (ประวัตินี้ไม่ถูกลบ)</p></div>`;
  }
  return top + stepper + body;
}

// =====================================================================
// รอบที่ 2: ใบเบิกค่าเดินทาง
// =====================================================================
const fmt = (n) => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const dt = (s) => { if (!s) return ''; const [, m, d] = s.split('-').map(Number); return `${d} ${MON[m - 1]}`; };
const dRange = (a, b) => a === b ? dt(a) : `${dt(a)}–${dt(b)}`;
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const addDays = (s, n) => new Date(Date.parse(s) + n * 864e5).toISOString().slice(0, 10);
const todayTH = () => (ST.trv && ST.trv.today) || new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const place = (s) => esc(String(s).split(' · ')[1] || s);
const set = () => ST.settings.settings;
const doc = (no) => ST.trv && ST.trv.list.find((d) => d.no === no);
const avs = (list) => `<span class="avs">${(list || []).map((t) => `<span class="av" title="${esc(t.name)}">${esc((t.name || '?').slice(0, 1))}</span>`).join('')}</span>`;

/** สถานะเคลียร์ตามกฎ 3/5/7 วัน (นับจากวันจบทริป) */
function clearState(d) {
  if (d.status !== 'open') return null;
  const s = set(), n = dayDiff(d.back, todayTH());
  const due = addDays(d.back, s.clearDue);
  if (n > s.clearMax) return { lv: 'late', txt: `เกินกำหนดเคลียร์ ${n - s.clearMax} วัน`, cls: 'p-over', due };
  if (n >= s.clearWarn) return { lv: 'warn', txt: `ใกล้เกินกำหนด (วันที่ ${n} จาก ${s.clearMax})`, cls: 'p-over', due };
  if (n >= s.clearDue) return { lv: 'due', txt: 'ครบกำหนดเคลียร์', cls: 'p-pending', due };
  if (n < 0) return { lv: 'trip', txt: 'อยู่ระหว่างทริป', cls: 'p-open', due };
  return { lv: 'ok', txt: `เคลียร์ภายใน ${dt(due)}`, cls: 'p-open', due };
}
const ST_LABEL = {
  submitted: ['p-pending', 'รออนุมัติ'], returned: ['p-refund', 'ส่งกลับให้แก้ไข'], rejected: ['p-mute', 'ไม่อนุมัติ'], approve: ['p-pending', 'อนุมัติแล้ว · รอจ่าย'],
  open: ['p-open', 'ได้รับเงิน · รอเคลียร์'], clearSub: ['p-open', 'ส่งเคลียร์แล้ว · รอตรวจ'], refund: ['p-refund', 'รอคืนเงิน'], topup: ['p-topup', 'รอจ่ายส่วนต่าง'], closed: ['p-closed', 'ปิดแล้ว'],
};
const BSTAGE_PILL = { ceo: 'รอ CEO เซ็น', ceoOk: 'CEO อนุมัติ · รอส่งเรื่อง', coo: 'รอ COO โอน' };
/** ใบที่รอโอน: บอกขั้นของใบเสนอ CEO ที่ใบนั้นอยู่จริง (เดิมขึ้น "รอโอน" เหมือนกันหมด) + ป้าย "เคลียร์แล้ว" ถ้าเคลียร์ก่อนโอน */
function waitPill(d) {
  const pre = (d.preClear ? '<span class="pill p-pre">เคลียร์แล้ว</span>' : '') + (docVia(d) === 'PC' ? '<span class="pill p-cash">เงินสำรองจ่าย</span>' : '');
  if (d.batch) { const st = docVia(d) === 'PC' && d.batchStage !== 'ceo' ? 'CEO อนุมัติ · รอ admin จ่าย' : BSTAGE_PILL[d.batchStage]; return pre + `<span class="pill p-pending">${st || 'อยู่ในใบเสนอ'}${pre ? '' : ` · ${esc(String(d.batch).replace(/^APV-\d{4}-/, 'APV-'))}`}</span>`; }
  return pre + `<span class="pill p-pending">${d.status === 'topup' ? 'รอจ่ายส่วนต่าง' : 'อนุมัติแล้ว'} · รอเข้าใบเสนอ</span>`;
}
function statusPill(d) {
  if (d.tripCancelled && d.status === 'refund') return '<span class="pill p-refund">ยกเลิกทริป · รอคืนเงิน</span>';
  if (d.tripCancelled && d.status === 'closed') return '<span class="pill p-mute">ยกเลิกทริป · คืนเงินแล้ว</span>';
  if (!d.cancelled && d.payouts && (d.status === 'topup' || d.status === 'refund')) { const n = poLeft(d).length; return `${d.status === 'refund' ? '<span class="pill p-refund">รอคืนเงิน</span>' : ''}${n ? `<span class="pill p-pending">รอจ่ายส่วนต่าง ${n} คน</span>` : ''}`; }
  if (!d.cancelled && (d.status === 'approve' || d.status === 'topup')) return waitPill(d);
  const cs = clearState(d); if (cs && cs.lv !== 'ok' && cs.lv !== 'trip') return `<span class="pill ${cs.cls}">${cs.txt}</span>`;
  if (d.status === 'rejected' && d.cancelled) return '<span class="pill p-mute">ยกเลิก</span>';
  const m = ST_LABEL[d.status] || ['p-mute', d.status]; return `<span class="pill ${m[0]}">${m[1]}</span>`;
}
function docCard(d, act = 'openDoc') {
  const cs = clearState(d), mine = d.staffId === ST.me.id, trv = !d.type || d.type === 'TRV';
  const hint = mine && d.status === 'returned' ? 'แก้ไขแล้วส่งใหม่' : mine && d.status === 'open' ? (d.clearReturn ? 'admin ส่งเคลียร์กลับให้แก้' : cs ? cs.txt : '') : mine && d.status === 'refund' ? `นำเงินคืน ${fmt(-d.diff)} บาทให้ admin` : '';
  const stops = d.stops || [];
  const where = trv ? (stops.length === 1 ? esc(String(stops[0]).split(' · ')[0]) + (String(stops[0]).includes(' · ') ? ` (${place(stops[0])})` : '') : stops.map(place).join(' → '))
    : esc(d.customer || d.cat || TYPE_LABEL[d.type] || '');
  const who = isAdmin() || isCeo() ? whoOf(d) : d.staffName;
  const amt = d.status === 'closed' && d.actual ? d.actual.total : d.requested;
  const mi = (ic, t, cls = '') => t ? `<span class="${cls}">${ms(ic)}<span>${t}</span></span>` : '';
  return `<div class="card dcard tcard" role="button" tabindex="0" data-act="${act}" data-v="${d.no}">
    <div class="dc-h"><b class="dc-t">${esc(d.title)}</b><span class="dc-amt num">${fmt(amt)}<small>บาท</small></span></div>
    <div class="dc-m">${mi('person', esc(who || ''), 'dc-who')}${mi('event', trv ? dRange(d.go, d.back) : dt(d.go), 'dc-dt')}${mi(trv ? (stops.length > 1 ? 'route' : 'location_on') : d.type === 'EXP' ? 'category' : 'storefront', where, 'dc-wh')}</div>
    ${hint ? `<div class="dc-hint">${ms('priority_high')}${esc(hint)}</div>` : ''}
    <div class="dc-f">${tpill(d.type || 'TRV')}${statusPill(d)}${d.type === 'EXP' && !docFiles(d).length && isAdmin() ? '<span class="pill p-mute">ยังไม่มีบิล</span>' : ''}${!mine && !isAdmin() && !isCeo() ? '<span class="pill p-mute">ร่วมเดินทาง</span>' : ''}<span class="dc-no num">${d.no}</span></div></div>`;
}
const listOr = (arr, empty, act) => arr.length ? `<div class="stack">${arr.map((d) => docCard(d, act)).join('')}</div>` : `<div class="card empty">${empty}</div>`;

async function loadTrv() {
  try { ST.trv = await api('trvList'); } catch (e) { fail(e); ST.trv = ST.trv || { list: [], people: [], today: todayTH() }; }
  render();
}
const needTrv = () => { if (!ST.trv) { loadTrv(); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; } return null; };

// ---------- หน้าหลัก ----------
function vDash() {
  const w = needTrv(); if (w) return w;
  const L = ST.trv.list, s = set();
  const sub = L.filter((d) => d.status === 'submitted'), clr = L.filter((d) => d.status === 'clearSub');
  const open = L.filter((d) => d.status === 'open'), late = open.filter((d) => ['late', 'warn'].includes((clearState(d) || {}).lv));
  const payq = L.filter((d) => !d.cancelled && (d.status === 'approve' || d.status === 'topup' || poLeft(d).length));
  const payAmt = payq.reduce((t, d) => t + (d.status === 'approve' ? d.requested : topupLeft(d)), 0);
  const kpi = (v, i, lab, val, meta, tone) => `<button class="card kpi ${tone === 'bad' ? 'kbad' : ''}" data-act="go" data-v="${v}"><span class="lab">${ms(i, 'style="font-size:18px"')}${lab}</span><span class="val" ${tone ? `style="color:var(--${tone})"` : ''}>${val}</span><span class="meta">${meta}</span></button>`;
  const lowPc = ST.trv.pcBalance < s.lowAlert;
  return `${trialBanner()}${vHomeNotice()}
    <div class="grid kpis" style="margin-top:12px">
      ${kpi('inbox', 'inbox', 'คำขอรอตรวจ', sub.length + clr.length, `ขอเบิก ${sub.length} · ส่งเคลียร์ ${clr.length}`, sub.length + clr.length ? 'warn' : '')}
      ${kpi('payq', 'approval', 'รอโอน', fmt(payAmt), `${payq.length} รายการ · ผ่าน CEO${payq.some((d) => !d.batch) ? ` · รอเข้าใบเสนอ ${payq.filter((d) => !d.batch).length}` : ''}`, '')}
      ${kpi('clear', 'fact_check', 'ค้างเคลียร์', open.length, late.length ? `ใกล้/เกินกำหนด ${late.length} ใบ` : 'ไม่มีใบเกินกำหนด', late.length ? 'bad' : '')}
      ${kpi('pc', 'savings', 'เงินสำรองจ่าย', fmt(ST.trv.pcBalance), lowPc ? `ต่ำกว่า ${fmt(s.lowAlert)} · ควรเติม` : 'คงเหลือ · ปกติ', lowPc ? 'bad' : '')}</div>
    <div class="grid g2" style="margin-top:14px"><div><h3 style="font-size:14px;color:var(--sub);margin:0 0 8px">ใบเบิกล่าสุด</h3>${listOr(L.slice(0, 6), 'ยังไม่มีใบเบิก · กด "ขอเบิกค่าเดินทาง" เพื่อเริ่ม')}</div>
      <div class="stack">${isAdmin() ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><button class="btn pri block" data-act="newReq" style="height:44px">${ms('route')}ขอเบิกค่าเดินทาง</button><button class="btn block" data-act="go" data-v="new" style="height:44px">${ms('add')}ใบอื่น (ADV/RMB/EXP)</button></div>` : ''}
      ${(() => { const pen = L.filter((d) => d.status === 'pending'); return pen.length ? `<button class="card kpi" data-act="go" data-v="inbox" style="flex-direction:row;align-items:center;gap:12px">${ms('receipt')}<span style="flex:1;text-align:left">เบิกคืนรอจ่าย ${pen.length} ใบ</span><b class="num">${fmt(pen.reduce((t, d) => t + d.requested, 0))}</b></button>` : ''; })()}
      <button class="card kpi" data-act="go" data-v="report" style="flex-direction:row;align-items:center;gap:12px">${ms('monitoring')}<span style="flex:1;text-align:left">รายงานค่าใช้จ่ายเดือนนี้</span>${ms('chevron_right')}</button></div></div>`;
}
function vHomeNotice() {
  const me = ST.me;
  return me.bankNotice ? `<div class="pwbox bad" style="margin-top:10px">${ms('account_balance')}<span>บัญชีรับโอนของคุณถูกเปลี่ยนเป็น <b>${esc(me.bankNotice.to)}</b> เมื่อ ${dtTime(me.bankNotice.at)} โดย ${esc(me.bankNotice.byName)} · ถ้าคุณไม่ได้แจ้งเปลี่ยน ติดต่อ Admin ทันที</span><button class="btn sm" data-act="ackNotice" style="margin-left:auto">รับทราบ</button></div>` : '';
}

function vMyTrips() {
  const w = needTrv(); if (w) return w;
  const me = ST.me.id, mine = ST.trv.list.filter((d) => (d.travelerIds || []).includes(me)).sort((a, b) => b.go.localeCompare(a.go));
  const todo = mine.filter((d) => d.staffId === me && ['returned', 'open', 'refund'].includes(d.status));
  const done = mine.filter((d) => ['closed', 'rejected'].includes(d.status)), wait = mine.filter((d) => !todo.includes(d) && !done.includes(d));
  const grp = (t, i, l) => l.length ? `<div class="tgrp"><h3>${ms(i, 'style="font-size:18px"')}${t}<span class="cnt">${l.length}</span></h3>${l.map((d) => docCard(d)).join('')}</div>` : '';
  const bankWarn = !ST.me.bank ? `<div class="pwbox warn" style="margin-bottom:12px">${ms('account_balance')}<span>ยังไม่มีบัญชีรับโอน · แจ้งผู้ดูแลเลขบัญชี (${esc(ST.custodianName)}) เพื่อรับเงินแบบโอน</span></div>` : '';
  return `${trialBanner()}${vHomeNotice()}<div class="hello" style="margin-top:12px"><span class="av">${esc(ST.me.name.slice(0, 1))}</span><div><b>สวัสดี ${esc(ST.me.name)}</b><small>เห็นเฉพาะทริปที่คุณร่วมเดินทาง</small></div><button class="btn pri" data-act="newReq">${ms('add')}ขอเบิกค่าเดินทาง</button></div>${bankWarn}
    <div class="grid g2e" style="align-items:start"><div>${grp('ต้องทำ', 'priority_high', todo)}${grp('รอดำเนินการ', 'hourglass_top', wait)}${mine.length ? '' : '<div class="card empty">ยังไม่มีทริป · กด "ขอเบิกค่าเดินทาง" เพื่อเริ่ม</div>'}</div><div>${grp('ปิดแล้ว', 'task_alt', done)}</div></div>`;
}

function vClaims() {
  const w = needTrv(); if (w) return w;
  const F = ST.claimF || 'all';
  const tabs = [['all', 'ทั้งหมด'], ['submitted', 'รออนุมัติ'], ['pending', 'รอจ่ายคืน'], ['approve', 'รอโอน'], ['open', 'รอเคลียร์'], ['clearSub', 'รอตรวจเคลียร์'], ['refund', 'รอคืนเงิน'], ['topup', 'รอจ่ายส่วนต่าง'], ['closed', 'ปิดแล้ว'], ['rejected', 'ไม่อนุมัติ/ยกเลิก']];
  const q = (ST.claimQ || '').toLowerCase();
  const T = ST.claimT || 'all';
  const L = ST.trv.list.filter((d) => (F === 'all' || d.status === F) && (T === 'all' || (d.type || 'TRV') === T) && (!q || [d.no, d.title, d.staffName, d.payee, d.customer, ...(d.stops || [])].join(' ').toLowerCase().includes(q)));
  return `<div class="toolbar"><input class="inp" id="cq" placeholder="ค้นหาเลขที่ งาน ชื่อ สถานที่" value="${esc(ST.claimQ || '')}" style="min-width:220px;flex:1"><select class="sel" id="cf" aria-label="สถานะ">${tabs.map(([k, l]) => `<option value="${k}" ${F === k ? 'selected' : ''}>${l} (${k === 'all' ? ST.trv.list.length : ST.trv.list.filter((d) => d.status === k).length})</option>`).join('')}</select><select class="sel" id="ct" aria-label="ประเภท">${opts([['all', 'ทุกประเภท'], ...Object.entries(TYPE_LABEL).map(([k, l]) => [k, `${k} · ${l}`])], T)}</select>${isAdmin() ? `<button class="btn pri" data-act="go" data-v="new">${ms('add')}สร้างใบใหม่</button>` : ''}</div>${listOr(L, 'ไม่พบใบเบิก')}`;
}
function vInbox() {
  const w = needTrv(); if (w) return w;
  const sub = ST.trv.list.filter((d) => d.status === 'submitted'), clr = ST.trv.list.filter((d) => d.status === 'clearSub'), ret = ST.trv.list.filter((d) => d.status === 'returned');
  return `<div class="grid g2e" style="align-items:start"><div><div class="tgrp"><h3>${ms('add_road', 'style="font-size:18px"')}ขอเบิกค่าเดินทาง<span class="cnt">${sub.length}</span></h3>${sub.length ? sub.map((d) => docCard(d)).join('') : '<div class="card empty">ไม่มีคำขอรออนุมัติ</div>'}</div>
    <div class="tgrp"><h3>${ms('fact_check', 'style="font-size:18px"')}ส่งเคลียร์ รอตรวจ<span class="cnt">${clr.length}</span></h3>${clr.length ? clr.map((d) => docCard(d, 'openClr')).join('') : '<div class="card empty">ไม่มีใบส่งเคลียร์</div>'}</div></div>
    <div>${(() => { const pen = ST.trv.list.filter((d) => d.status === 'pending'); return pen.length ? `<div class="tgrp"><h3>${ms('receipt', 'style="font-size:18px"')}เบิกคืน รอจ่าย<span class="cnt">${pen.length}</span></h3>${pen.map((d) => docCard(d)).join('')}</div>` : ''; })()}${ret.length ? `<div class="tgrp"><h3>${ms('edit_note', 'style="font-size:18px"')}ส่งกลับให้แก้ · รอส่งใหม่<span class="cnt">${ret.length}</span></h3>${ret.map((d) => docCard(d)).join('')}</div>` : ''}</div></div>`;
}
function vClearList() {
  const w = needTrv(); if (w) return w;
  const rank = { late: 0, warn: 1, due: 2, ok: 3, trip: 4 };
  const open = ST.trv.list.filter((d) => d.status === 'open').sort((a, b) => rank[clearState(a).lv] - rank[clearState(b).lv] || a.back.localeCompare(b.back));
  const clr = ST.trv.list.filter((d) => d.status === 'clearSub'), money = ST.trv.list.filter((d) => d.status === 'refund');
  const s = set();
  return `<div class="infob">${ms('info')}<span>เคลียร์ภายใน <b>${s.clearDue}</b> วันหลังจบทริป · เตือนวันที่ <b>${s.clearWarn}</b> · เกิน <b>${s.clearMax}</b> วัน = เกินกำหนด</span></div>
    <div class="grid g2e" style="align-items:start"><div><div class="tgrp"><h3>${ms('pending_actions', 'style="font-size:18px"')}ยังไม่เคลียร์<span class="cnt">${open.length}</span></h3>${open.length ? open.map((d) => docCard(d)).join('') : '<div class="card empty">ไม่มีใบค้างเคลียร์</div>'}</div></div>
    <div><div class="tgrp"><h3>${ms('fact_check', 'style="font-size:18px"')}ส่งเคลียร์ รอตรวจ<span class="cnt">${clr.length}</span></h3>${clr.length ? clr.map((d) => docCard(d, 'openClr')).join('') : '<div class="card empty">ไม่มี</div>'}</div>
      ${money.length ? `<div class="tgrp"><h3>${ms('currency_exchange', 'style="font-size:18px"')}รอรับคืน / รอจ่ายส่วนต่าง<span class="cnt">${money.length}</span></h3>${money.map((d) => docCard(d)).join('')}</div>` : ''}</div></div>`;
}

// ---------- ฟอร์มขอเบิก ----------
// ----- ค่ารถ: รถน้ำมัน / รถไฟฟ้า / ไม่เบิก -----
const CAR = { fuel: ['local_gas_station', 'รถน้ำมัน', 'คิดตามระยะ'], ev: ['ev_station', 'รถไฟฟ้า', 'คิดค่าชาร์จ'], none: ['money_off', 'ไม่เบิก', 'ค่าน้ำมัน/ชาร์จ'] };
const CAR_WHY = ['รถไฟฟ้า วิ่งใกล้ ไม่ต้องชาร์จ', 'ชาร์จ/เติมที่บริษัทแล้ว', 'ไปกับรถคนอื่น/รถลูกค้า'];
const VEH_NONE_WHY = 'ไปกับรถคนอื่น/รถลูกค้า';
const p0Of = (d) => d.plan || {};
function vehOfPlan(p) { const v = p.veh; if (!v) return { mode: '', id: '', plate: '', prov: '' }; return { mode: v.mode, id: v.id || '', plate: v.plate || '', prov: v.prov || '' }; }
function vehHtml(p) {
  const v = p.veh; if (!v) return '';
  if (v.mode === 'none') return 'ไม่ได้ใช้รถของเรา (ไปกับรถคนอื่น/รถลูกค้า)';
  const t = v.type || (p.car === 'ev' ? 'ev' : p.car === 'fuel' ? 'fuel' : '');
  return `<span class="plate">${esc(v.plate)}</span> ${esc(v.prov || '')}${v.name ? ` · ${esc(v.name)}` : v.mode === 'own' ? ' · รถอื่น/รถส่วนตัว' : ''}${t ? ` · ${t === 'ev' ? 'รถไฟฟ้า' : 'รถน้ำมัน'}` : ''}`;
}
const vehTextPlain = (p) => { const v = p.veh; if (!v) return ''; if (v.mode === 'none') return 'ไม่ได้ใช้รถของเรา (ไปกับรถคนอื่น/รถลูกค้า)'; return `${p.car === 'ev' || v.type === 'ev' ? 'รถไฟฟ้า' : 'รถน้ำมัน'} · ทะเบียน ${v.plate}${v.prov ? ' ' + v.prov : ''}${v.name ? ` (${v.name})` : v.mode === 'own' ? ' (รถอื่น/รถส่วนตัว)' : ''}`; };
function vehBox(f) {
  const X = !!f.extNo, V = (ST.settings.vehicles || []), v = f.veh || { mode: '' };
  const open = !X && (!v.mode || f.vehOpen);
  const tyPill = (car) => `<span class="vty ${car === 'ev' ? 'ev' : 'fu'}">${ms(car === 'ev' ? 'ev_station' : 'local_gas_station')}${car === 'ev' ? 'รถไฟฟ้า' : 'รถน้ำมัน'}</span>`;
  const plate = (pl, pv) => `<span class="vplate"><b>${esc(pl)}</b>${pv ? `<small>${esc(pv)}</small>` : ''}</span>`;
  const coCard = (x, on, tail) => `<button type="button" class="vcard ${on ? 'on' : ''}" data-act="${tail ? 'vehOpen' : 'vehPick'}" data-v="co:${esc(x.id)}" ${X ? 'disabled' : ''} aria-pressed="${on}">${plate(x.plate, x.prov)}<span class="vinfo"><b>${esc(x.name || 'รถของบริษัท')}</b>${tyPill(x.car)}</span>${tail || `<span class="vrad" aria-hidden="true"></span>`}</button>`;
  const altBtn = (mode, ic, l, sub, on) => `<button type="button" class="valt ${on ? 'on' : ''}" data-act="vehPick" data-v="${mode}" aria-pressed="${on}">${ms(ic)}<b>${l}</b><small>${sub}</small></button>`;
  const change = X ? '' : `<span class="vchg">${ms('swap_horiz')}เปลี่ยน</span>`;
  let body;
  if (open) {
    body = `${V.length ? `<div class="vgrid">${V.map((x) => coCard(x, v.mode === 'co' && v.id === x.id)).join('')}</div>` : `<p class="formula" style="margin:0 0 8px">ยังไม่มีรถของบริษัท${isAdmin() ? ' · เพิ่มได้ที่ ตั้งค่า → ค่าทั่วไป → รถของบริษัท' : ''}</p>`}
      <div class="valts">${altBtn('own', 'edit', 'รถอื่น / รถส่วนตัว', 'พิมพ์ทะเบียนเอง', v.mode === 'own')}${altBtn('none', 'no_crash', 'ไม่ได้ใช้รถของเรา', 'ไปกับรถคนอื่น/รถลูกค้า', v.mode === 'none')}</div>`;
  } else if (v.mode === 'co') {
    const x = V.find((y) => y.id === v.id) || { id: v.id, plate: v.plate, prov: v.prov, name: (v.name || '') + ' (ลบจากตั้งค่าแล้ว)', car: f.car === 'ev' ? 'ev' : 'fuel' };
    body = coCard(x, true, change);
  } else if (v.mode === 'own') {
    body = `<button type="button" class="vcard on" data-act="vehOpen" ${X ? 'disabled' : ''}>${v.plate ? plate(v.plate, v.prov) : `<span class="vic">${ms('edit')}</span>`}<span class="vinfo"><b>รถอื่น / รถส่วนตัว</b><small>${v.plate ? 'ทะเบียนที่พิมพ์ด้านล่าง' : 'พิมพ์ทะเบียนด้านล่าง'}</small></span>${change}</button>`;
  } else {
    body = `<button type="button" class="vcard on" data-act="vehOpen" ${X ? 'disabled' : ''}><span class="vic">${ms('no_crash')}</span><span class="vinfo"><b>ไม่ได้ใช้รถของเรา</b><small>ไปกับรถคนอื่น/รถลูกค้า · ไม่เบิกค่ารถ</small></span>${change}</button>`;
  }
  const own = v.mode === 'own' ? `<div class="vown"><div class="field"><label for="f-vplate">ทะเบียน</label><input class="inp" id="f-vplate" data-vf="plate" maxlength="20" value="${esc(v.plate)}" placeholder="เช่น 3ขค 4455" ${X ? 'readonly' : ''}></div><div class="field"><label for="f-vprov">จังหวัด</label><input class="inp" id="f-vprov" data-vf="prov" maxlength="40" value="${esc(v.prov)}" placeholder="เช่น ชัยนาท" ${X ? 'readonly' : ''}></div></div>` : '';
  return `<div class="field full" id="vehField"><label>รถที่ใช้${X ? ' (ตามใบเดิม)' : ''}</label><div id="vehPick" tabindex="-1" class="vpick">${body}</div>${own}</div>`;
}
function vehCard(D) {
  const L = D.vehicles || [];
  const row = (x, i) => `<div class="vrow"><input class="inp" aria-label="ทะเบียน" placeholder="ทะเบียน เช่น 1กข 1234" data-veh="${i}" data-k="plate" value="${esc(x.plate)}"><input class="inp" aria-label="จังหวัด" placeholder="จังหวัด" data-veh="${i}" data-k="prov" value="${esc(x.prov)}">
      <input class="inp" aria-label="รุ่น / ชื่อเรียก" placeholder="รุ่น เช่น MG4 สีขาว" data-veh="${i}" data-k="name" value="${esc(x.name)}"><select class="sel" aria-label="ประเภทรถ" data-veh="${i}" data-k="car"><option value="fuel" ${x.car !== 'ev' ? 'selected' : ''}>รถน้ำมัน</option><option value="ev" ${x.car === 'ev' ? 'selected' : ''}>รถไฟฟ้า</option></select>
      <button class="btn sm ghost" data-act="vehDel" data-v="${i}" aria-label="ลบรถ ${esc(x.plate)}">${ms('delete')}</button></div>`;
  return `<div class="card"><h3>${ms('garage')}รถของบริษัท<span class="r">${L.length} คัน</span></h3><p class="formula" style="margin:0 0 8px">ผู้ขอเลือกทะเบียนจากรายการนี้ · ระบบตั้งรถน้ำมัน/รถไฟฟ้าให้ตามประเภท</p>
    <div class="vlist">${L.map(row).join('') || '<div class="empty" style="padding:10px">ยังไม่มีรถ</div>'}</div><button class="btn sm" style="margin-top:8px" data-act="vehAdd">${ms('add')}เพิ่มรถ</button></div>`;
}

function carText(p, s) {
  const car = p.car || 'fuel';
  if (car === 'none') return ['ค่าน้ำมัน/ค่าชาร์จ', `ไม่เบิก${p.carWhy ? ` · ${esc(p.carWhy)}` : ''}`];
  if (car === 'ev') return ['ค่าชาร์จรถไฟฟ้า', `${fmt(p.km)} กม. ÷ ${p.kmPer || s.kmPerKwh || 6} × ${p.price}`];
  return ['ค่าน้ำมัน', `${fmt(p.km)} กม. ÷ ${p.kmPer || s.kmPerL} × ${p.price}`];
}
const carRow = (p, s) => { const c = carText(p, s); return `<div><span>${c[0]}<br><span class="f">${c[1]}${p.fuelAdj ? `<br><b>ปรับก่อนโอน</b> จาก ${fmt(p.fuelAdj.from)} · ${esc(p.fuelAdj.note)}` : ''}</span></span><b class="${(p.car || 'fuel') === 'none' ? 'zero' : ''}">${fmt(p.fuel)}</b></div>`; };
function carBox(f, k) {
  const car = f.car || 'fuel', X = !!f.extNo, s = set();
  const vm = (f.veh || {}).mode, vco = vm === 'co' ? ((ST.settings.vehicles || []).find((x) => x.id === f.veh.id) || {}).car || null : null;
  const lockCar = (key) => (vm === 'none' && key !== 'none') || (vco && key !== 'none' && key !== vco);
  const seg = Object.entries(CAR).map(([key, [ic, l, sub]]) => `<button type="button" class="${car === key ? 'on' : ''}" data-act="carSet" data-v="${key}" aria-pressed="${car === key}" ${X || lockCar(key) ? 'disabled' : ''}>${ms(ic)}<b>${l}</b><small>${sub}</small></button>`).join('');
  const why = car === 'none' ? `<div class="field" style="margin-top:10px"><label for="f-carwhy">เหตุผลที่ไม่เบิก</label><div class="cwhy">${CAR_WHY.map((w) => `<button type="button" class="${f.carWhy === w ? 'on' : ''}" data-act="carWhy" data-v="${esc(w)}" ${X ? 'disabled' : ''}>${f.carWhy === w ? ms('check', 'style="font-size:16px"') : ''}${esc(w)}</button>`).join('')}</div>
      <input class="inp" id="f-carwhy" data-f="carWhy" maxlength="120" value="${esc(f.carWhy)}" placeholder="หรือพิมพ์เหตุผลเอง" style="margin-top:6px" ${X ? 'readonly' : ''}></div>
      <p class="formula" style="margin:6px 0 0">${ms('route', 'style="font-size:15px;vertical-align:-3px"')} ยังบันทึกระยะ ${fmt(k.km)} กม. ไว้ในรายงาน · ถ้าระหว่างทางต้องชาร์จ/เติมจริง ใส่ยอดตอนเคลียร์ได้</p>` : '';
  const ev = car === 'ev' ? `<div class="field" style="margin-top:10px;max-width:220px"><label for="f-pev">ค่าไฟชาร์จ (บาท/kWh)</label><input class="inp num" type="number" inputmode="decimal" id="f-pev" data-f="priceEv" value="${esc(f.priceEv)}" ${X ? 'readonly' : ''}></div>
      <p class="formula" style="margin:6px 0 0">${fmt(k.km)} กม. ÷ ${s.kmPerKwh || 6} กม./kWh × ${k.price} บาท = <b>${fmt(k.fuel)}</b> บาท · ตอนเคลียร์ใส่ค่าชาร์จจริงตามใบเสร็จ/สลิปแอปชาร์จ</p>` : '';
  const hint = f.evHint ? `<div class="banner info" style="margin-top:10px">${ms('lightbulb')}<span>${esc(f.evHint)}</span></div>` : '';
  return `${vehBox(f)}<div class="field full" id="carField"><label>ค่ารถ${X ? ' (ตามใบเดิม)' : ''}</label><div class="carseg" role="group" aria-label="ค่ารถ">${seg}</div>${hint}${why}${ev}</div>`;
}

function newForm(d) {
  const s = set();
  if (d) return { editNo: d.no, staffId: d.staffId, travelerIds: d.travelers.map((t) => t.id).filter((x) => x !== d.staffId), title: d.title, go: d.go, back: d.back, stops: [...d.stops], geo: [...(d.geo || d.stops.map(() => null))], kmManual: !!d.kmReason || d.kmCalc == null, km: d.plan.km, kmReason: d.kmReason || '', kmCalc: d.kmCalc, kmWhy: '', rooms: d.plan.rooms, roomList: roomListForm(d.plan), hotelOver: false, hotelRate: '', hotelReason: '', hotelSkip: [...(d.plan.hotelSkip || [])], hotelSkipWhy: d.plan.hotelSkipWhy || '', hotelSkipRef: d.plan.hotelSkipRef || '', extras: (d.plan.extras || []).map((e) => ({ ...e })), car: d.plan.car || 'fuel', carWhy: d.plan.carWhy || '', veh: vehOfPlan(d.plan), price: d.plan.car === 'ev' || d.plan.car === 'none' ? s.fuelPrice : d.plan.price, priceEv: d.plan.car === 'ev' ? d.plan.price : (s.evPrice || 8), evAsked: true };
  const t = todayTH();
  return { staffId: ST.me.id, travelerIds: [], title: '', go: addDays(t, 1), back: addDays(t, 2), stops: [''], geo: [null], kmManual: false, km: '', kmReason: '', kmCalc: null, kmWhy: '', rooms: 1, roomList: [{ rate: '', why: '' }], hotelOver: false, hotelRate: '', hotelReason: '', hotelSkip: [], hotelSkipWhy: '', hotelSkipRef: '', extras: [], car: 'fuel', carWhy: '', veh: { mode: '', id: '', plate: '', prov: '' }, price: s.fuelPrice, priceEv: s.evPrice || 8, evAsked: false };
}
/** รอบ 18: รายการห้อง (แต่ละห้องราคาต่อคืนของตัวเอง) · ใบเดิมที่มีแค่ rooms × rate แปลงเป็นรายการให้ */
function roomListForm(p) {
  if (Array.isArray(p.roomList) && p.roomList.length) return p.roomList.map((r) => ({ rate: r.over ? r.rate : '', why: r.why || '' }));
  return Array.from({ length: Math.max(1, p.rooms || 1) }, () => ({ rate: p.hotelOver ? p.hotelRate || '' : '', why: p.hotelOver ? p.hotelReason || '' : '' }));
}
const roomsOut = (f) => ({ roomList: (f.roomList || []).map((r) => ({ rate: r.rate, why: r.why })), rooms: (f.roomList || []).length || 1, hotelOver: false });
/** ราคาห้องต่อคืนของแผน (ใบใหม่มี roomList · ใบเดิม = rooms × rate) */
const roomRatesOf = (p) => (Array.isArray(p.roomList) && p.roomList.length ? p.roomList.map((r) => r.rate) : Array.from({ length: p.rooms || 1 }, () => p.rate || set().hotel));
const nightCapOf = (p) => (p.nightCap != null ? p.nightCap : (p.rooms || 1) * (p.rate || set().hotel));
/** "2 ห้อง (600 + 800 = 1,400/คืน)" · ห้องราคาเท่ากัน "2 ห้อง × 600" */
const roomsLine = (rates) => rates.length > 1 && rates.some((x) => x !== rates[0]) ? `${rates.length} ห้อง (${rates.map(fmt).join(' + ')} = ${fmt(rates.reduce((t, x) => t + x, 0))}/คืน)` : `${rates.length} ห้อง × ${fmt(rates[0])}`;
/** เหตุผลของห้องที่เกินเกณฑ์ (แผนใหม่) หรือ hotelReason (ใบเดิม) */
const roomWhy = (p) => Array.isArray(p.roomList) ? p.roomList.map((r, i) => (r.over ? `ห้อง ${i + 1} ${fmt(r.rate)}: ${esc(r.why)}` : '')).filter(Boolean).join(' · ') : p.hotelOver && p.hotelReason ? esc(p.hotelReason) : '';
/** รอบ 15: คืนที่ไม่เบิกค่าที่พัก (คืน = วันที่เข้าพัก go .. back-1) */
function hotelSkipOf(f, nights) {
  if (f.hotelSkipOn === false || !f.go) return [];
  const ok = new Set(Array.from({ length: nights }, (_, i) => addDays(f.go, i)));
  return [...new Set(f.hotelSkip || [])].filter((x) => ok.has(x)).sort();
}
const hotelSkipOut = (f, k) => ({ hotelSkip: k.skip, hotelSkipWhy: k.skip.length ? f.hotelSkipWhy : '', hotelSkipRef: k.skip.length ? f.hotelSkipRef : '' });
const skipText = (p) => (p.hotelSkip || []).length ? `ไม่เบิก ${p.hotelSkip.length} คืน (${p.hotelSkip.map((x) => dt(x)).join(', ')})${p.hotelSkipWhy ? ' · ' + esc(p.hotelSkipWhy) : ''}${p.hotelSkipRef ? ' · ' + esc(p.hotelSkipRef) : ''}` : '';
function calcForm(f) {
  const s = set(), ddays = f.go && f.back && f.back >= f.go ? dayDiff(f.go, f.back) + 1 : 1, nights = Math.max(0, ddays - 1), people = 1 + f.travelerIds.filter((x) => x !== f.staffId).length;
  const km = f.extNo && f.baseManual && !f.kmManual ? Math.round((f.baseKm + (f.kmCalc != null && f.baseCalc != null ? f.kmCalc - f.baseCalc : 0)) * 10) / 10 : f.kmManual || f.kmCalc == null ? Number(f.km) || 0 : f.kmCalc, skip = hotelSkipOf(f, nights), paidNights = nights - skip.length, roomRates = (f.roomList && f.roomList.length ? f.roomList : [{}]).map((r) => Number(r.rate) > 0 ? Number(r.rate) : s.hotel), rooms = roomRates.length, nightCap = roomRates.reduce((t, x) => t + x, 0), rate = nightCap / rooms, roomOver = roomRates.some((x) => x > s.hotel);
  const car = f.car || 'fuel', kmPer = car === 'ev' ? (s.kmPerKwh || 6) : s.kmPerL, price = car === 'ev' ? (Number(f.priceEv) || s.evPrice || 8) : car === 'none' ? 0 : (Number(f.price) || s.fuelPrice);
  const fuel = car === 'none' ? 0 : Math.ceil(km / kmPer * price), allowance = people * ddays * s.allowance, hotel = paidNights * nightCap;
  const extras = f.extras.filter((e) => e.desc && Number(e.amount) > 0).reduce((t, e) => t + Number(e.amount), 0);
  return { ddays, nights, paidNights, skip, people, km, rate, rooms, roomRates, nightCap, roomOver, car, kmPer, price, fuel, allowance, hotel, extras, total: fuel + allowance + hotel + extras };
}
let routeT = null, routeSeq = 0;
function refreshRoute() {
  const f = ST.form; if (!f) return; clearTimeout(routeT);
  const idx = f.stops.map((x, i) => (x.trim() ? i : -1)).filter((i) => i >= 0); const stops = idx.map((i) => f.stops[i].trim()), geo = idx.map((i) => f.geo[i] || null);
  if (!stops.length) { f.kmCalc = null; f.kmWhy = ''; return; }
  const my = ++routeSeq; f.kmLoading = true;
  routeT = setTimeout(async () => {
    const ks = $('#kmStatus'); if (ks && my === routeSeq) ks.innerHTML = '<span class="spin"></span><span>กำลังคำนวณระยะทาง…</span>';
    try { const r = await api('route', { stops, geo }); if (my !== routeSeq || !ST.form) return; f.kmCalc = r.km; f.kmSrc = r.src || null; f.kmWhy = r.why || ''; f.legs = r.legs || null; f.pts = r.pts || null; if (r.src === 'est' && (!f.kmManual || f.kmAuto)) { f.kmManual = true; f.kmAuto = true; f.km = r.km; } else if (r.src !== 'est' && f.kmAuto) { f.kmManual = false; f.kmAuto = false; } }
    catch (e) { if (my === routeSeq && ST.form) { f.kmCalc = null; f.kmWhy = errMsg(e); } }
    if (my === routeSeq && ST.form) { f.kmLoading = false; if (ST.view === 'req') setTimeout(() => { updReq(['#kmField', '.leg']); updCalc(); }, 0); }
    if (my === routeSeq && ST.form) checkOpt(stops, geo, my);
  }, 450);
}
/** แนะนำลำดับเส้นทางที่สั้นกว่า (ไม่สลับเองจนกว่าจะกดปุ่ม) */
async function checkOpt(stops, geo, my) {
  const f = ST.form; f.opt = null;
  if (stops.length < 2 || f.kmCalc == null) { updReq(['#optBar']); return; }
  try { const r = await api('routeOpt', { stops, geo }); if (my !== routeSeq || ST.form !== f) return; f.opt = r.save > 0 ? { ...r, stops, geo } : null; }
  catch (e) { f.opt = null; }
  if (ST.view === 'req') setTimeout(() => updReq(['#optBar']), 0);
}
function optBar(f) {
  const src = (x) => x === 'google' ? 'Google Maps' : x === 'osrm' ? 'OSRM' : 'ค่าประมาณ';
  if (f.optApplied) return `<div id="optBar" class="optbar done">${ms('check_circle', 'style="color:var(--brand)"')}<span class="ob-t"><b>จัดลำดับแล้ว · ประหยัด ${fmt(f.optApplied.save)} กม.</b><small>คำนวณโดย ${src(f.optApplied.src)}</small></span><button class="btn sm" data-act="optUndo">${ms('undo')}ใช้ลำดับเดิม</button></div>`;
  if (!f.opt) return '<div id="optBar" hidden></div>';
  const names = f.opt.order.map((i) => place(f.opt.stops[i])).join(' → ');
  return `<div id="optBar" class="optbar">${ms('alt_route')}<span class="ob-t"><b>สลับลำดับแล้วสั้นลง ${fmt(f.opt.save)} กม.</b><small>${names} · ${fmt(f.opt.km)} กม. แทน ${fmt(f.opt.cur)} กม.</small></span><button class="btn sm pri" data-act="optApply">${ms('swap_vert')}จัดลำดับให้สั้นที่สุด</button></div>`;
}
/** ฟอร์มต่อทริป: ใช้ฟอร์มขอเบิกเดิม แต่ล็อกของเดิมไว้ (สถานที่ ผู้เดินทาง ค่าใช้จ่ายอื่น วันไป) */
function extForm(d) {
  const f = newForm(d); f.editNo = null; f.extNo = d.no; f.lockN = d.stops.length; f.lockEx = (d.plan.extras || []).length; f.lockTrav = d.travelers.map((t) => t.id); f.lockRm = f.roomList.length;
  f.backMin = d.back; f.prevTotal = d.requested; f.note = ''; f.kmManual = false; f.kmAuto = true;
  // ระยะเดิมแก้เอง (ต่างจากที่ระบบคำนวณ) → ใช้ระยะเดิม + ระยะที่ระบบคำนวณเพิ่มจากสถานที่ใหม่
  f.baseKm = d.plan.km; f.baseCalc = d.kmCalc; f.baseManual = d.kmCalc != null && Math.abs(d.plan.km - d.kmCalc) >= 0.5; f.baseReason = d.kmReason || '';
  return f;
}
function vReq() {
  if (!ST.trv) return needTrv();
  const f = ST.form || (ST.form = newForm()); const s = set(), k = calcForm(f), people = ST.trv.people || [];
  const nameOf = (id) => (people.find((p) => p.id === id) || {}).name || (id === ST.me.id ? ST.me.name : id);
  const cur = f.editNo && doc(f.editNo);
  const X = !!f.extNo, lockT = f.lockTrav || [];
  const staffSel = isAdmin() && !X ? `<div class="field full"><label for="f-staff">ผู้รับเงิน (รับเงินและรับผิดชอบเคลียร์)</label><select class="sel" id="f-staff" data-f="staffId" ${f.editNo ? 'disabled' : ''}>${people.filter((p) => p.role === 'user' || p.role === 'admin').map((p) => `<option value="${p.id}" ${p.id === f.staffId ? 'selected' : ''}>${esc(p.name)}${p.hasBank ? '' : ' (ยังไม่มีบัญชีรับโอน)'}</option>`).join('')}</select></div>` : '';
  const others = people.filter((p) => p.id !== f.staffId);
  const trav = `<div class="field full"><label>ผู้เดินทาง <span class="num">${k.people}</span> คน <span style="font-weight:400">· เบี้ยเลี้ยงคิดตามจำนวนคน</span></label>
    <div class="chips"><span class="chip" style="border-color:var(--brand)">${ms('person', 'style="font-size:16px"')}${esc(nameOf(f.staffId))} · ผู้รับเงิน</span>${f.travelerIds.filter((x) => x !== f.staffId).map((id) => `<span class="chip">${esc(nameOf(id))}${X && lockT.includes(id) ? '' : `<button class="btn sm ghost" style="height:20px;padding:0 2px" data-act="travDel" data-v="${id}" aria-label="เอา ${esc(nameOf(id))} ออก">${ms('close', 'style="font-size:16px"')}</button>`}</span>`).join('')}</div>
    ${others.filter((p) => !f.travelerIds.includes(p.id)).length ? `<select class="sel" id="f-addtrav" style="margin-top:6px;max-width:280px"><option value="">+ เพิ่มผู้เดินทาง</option>${others.filter((p) => !f.travelerIds.includes(p.id)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>` : ''}</div>`;
  const custs = ST.settings.customers || [];
  const stops = `<div class="field full"><label>สถานที่ (ตามลำดับที่ไป)</label><div class="route">
      <div class="stop ro"><span class="pin home">${ms('home', 'style="font-size:15px"')}</span><span>${esc(ST.settings.home.name)}</span><span></span></div>
      ${f.stops.map((x, i) => X && i < f.lockN ? `<div class="stop ro"><span class="pin">${i + 1}</span><span>${esc(x)} <span class="pill p-mute" style="margin-left:4px">เดิม</span></span><span class="leg" id="leg-${i}">${f.legs && f.legs[i] != null && f.kmCalc != null ? fmt(f.legs[i]) + ' กม.' : ''}</span></div>` : `<div class="stop"><span class="pin">${i + 1}</span><input class="inp" id="f-stop-${i}" data-stop="${i}" value="${esc(x)}" placeholder="พิมพ์ชื่อลูกค้า / สถานที่ แล้วเลือกจากรายการ" aria-label="สถานที่ที่ ${i + 1}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="ta-${i}" aria-expanded="false">${f.geo[i] ? `<span class="ta-ok" title="ได้พิกัดจาก Google Maps">${ms('location_on', 'style="font-size:16px"')}</span>` : ''}<div class="ta" id="ta-${i}" role="listbox" hidden></div>
        <span class="leg" id="leg-${i}">${f.legs && f.legs[i] != null && f.kmCalc != null ? fmt(f.legs[i]) + ' กม.' : ''}</span>${f.stops.length > 1 && !(X && i < f.lockN) ? `<button class="xbtn" data-act="stopDel" data-v="${i}" aria-label="ลบสถานที่ที่ ${i + 1}">${ms('close', 'style="font-size:18px"')}</button>` : '<span></span>'}</div>`).join('')}
      <div class="stop ro"><span class="pin home">${ms('home', 'style="font-size:15px"')}</span><span>กลับ ${esc(ST.settings.home.name)}</span><span class="leg" id="leg-back">${f.legs && f.kmCalc != null ? fmt(f.legs[f.legs.length - 1]) + ' กม.' : ''}</span></div></div>
    <datalist id="custList">${custs.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
    ${X ? '' : optBar(f)}
    <button class="btn sm" style="align-self:flex-start;margin-top:6px" data-act="stopAdd">${ms('add_location_alt')}${X ? 'เพิ่มสถานที่ต่อ' : 'เพิ่มสถานที่'}</button></div>`;
  const kmBox = `<div class="field full" id="kmField"><label>ระยะทางไป-กลับ</label><div class="kmbox">${ms('route')}
      <span id="kmStatus" style="display:contents">${f.kmLoading ? '<span class="spin"></span><span>กำลังคำนวณระยะทาง…</span>' : f.kmCalc != null ? (f.kmSrc === 'est' ? `<span>ประมาณ <b class="num">${fmt(f.kmCalc)}</b> กม. <span style="color:var(--warn)">(เส้นตรง × 1.3 · บริการแผนที่ใช้ไม่ได้ตอนนี้ ตรวจแล้วแก้ได้ ไม่ต้องใส่เหตุผล)</span></span>` : `<span>ระบบคำนวณ <b class="num">${fmt(f.kmCalc)}</b> กม. (${f.kmSrc === 'google' ? 'Google Maps' : f.kmSrc === 'osrm' ? 'OSRM · OpenStreetMap' : 'OpenRouteService'})</span>${f.pts ? `<a class="btn sm ghost" href="${gmLink(f.pts)}" target="_blank" rel="noopener">${ms('map')}ดูเส้นทาง</a>` : ''}`) : `<span style="color:var(--sub)">${esc(f.kmWhy || 'ใส่สถานที่เพื่อคำนวณ')}</span>`}</span>
      ${f.kmCalc != null ? `<label class="ckl" style="margin-left:auto"><input type="checkbox" id="f-kmman" data-fchk="kmManual" ${f.kmManual ? 'checked' : ''}> แก้ระยะเอง</label>` : ''}</div>
      ${f.extNo && f.baseManual && !f.kmManual ? `<p class="formula" style="margin:8px 0 0">ระยะเดิมแก้เองไว้ ${fmt(f.baseKm)} กม. (ระบบคำนวณเดิม ${fmt(f.baseCalc)}) · ใช้ระยะเดิม + ส่วนที่เพิ่มตามระบบ = <b>${fmt(calcForm(f).km)}</b> กม.</p>` : ''}
      ${f.kmManual || f.kmCalc == null ? `<div class="fgrid" style="margin-top:8px"><div class="field"><label for="f-km">ระยะทางไป-กลับ (กม.)</label><input class="inp num" type="number" inputmode="decimal" id="f-km" data-f="km" value="${esc(f.km)}"></div>
        <div class="field"><label for="f-kmr">เหตุผล${f.kmCalc != null && f.kmSrc !== 'est' ? ' <span style="color:var(--bad)">*</span>' : ' (ถ้ามี)'}</label><input class="inp" id="f-kmr" data-f="kmReason" value="${esc(f.kmReason)}" placeholder="${f.kmCalc != null ? 'เช่น ถนนปิด ต้องอ้อม' : 'เช่น วัดจากไมล์รถ'}"></div></div>` : ''}</div>`;
  // รอบ 18: รายการห้อง — แต่ละห้องใส่ราคาเอง (ว่าง = ตามเกณฑ์) · ห้องเกินเกณฑ์ต้องมีเหตุผล · ต่อทริปแก้ห้องเดิมไม่ได้ เพิ่มห้องได้
  const rl = f.roomList && f.roomList.length ? f.roomList : (f.roomList = [{ rate: '', why: '' }]), lockRm = X ? (f.lockRm || 0) : 0;
  const roomRow = (r, i) => { const over = Number(r.rate) > s.hotel;
    if (i < lockRm) return `<div class="rmrow"><span class="rmno">ห้อง ${i + 1}</span><span class="rmlock num">${fmt(Number(r.rate) > 0 ? Number(r.rate) : s.hotel)} <small>บาท/คืน</small> <span class="pill p-mute">เดิม</span></span></div>`;
    return `<div class="rmrow"><span class="rmno">ห้อง ${i + 1}</span><input class="inp num" type="number" inputmode="decimal" id="f-rm-${i}" data-rm="${i}:rate" value="${esc(r.rate)}" placeholder="${fmt(s.hotel)} (ตามเกณฑ์)" aria-label="ราคาห้อง ${i + 1} ต่อคืน"><span class="rmunit">บาท/คืน</span>${rl.length > 1 ? `<button class="xbtn" data-act="rmDel" data-v="${i}" aria-label="ลบห้อง ${i + 1}">${ms('close', 'style="font-size:18px"')}</button>` : '<span></span>'}
      <div class="rmwhy" id="f-rmwb-${i}" ${over ? '' : 'hidden'}><input class="inp" id="f-rmw-${i}" data-rm="${i}:why" value="${esc(r.why || '')}" placeholder="เหตุผลที่ห้องนี้เกินเกณฑ์ * เช่น ห้องเตียงคู่เต็ม"><small class="rmwarn" id="f-rmx-${i}" ${Number(r.rate) > s.hotelWarn ? '' : 'hidden'}>เกินยอดเตือน ${fmt(s.hotelWarn)} บาท</small></div></div>`; };
  const hotel = k.nights ? `<div class="field full" id="hotelField"><label>ห้องพัก <span style="font-weight:400;color:var(--sub)">· ตามเกณฑ์ ${fmt(s.hotel)} บาท/ห้อง/คืน · ไม่ใส่ราคา = ตามเกณฑ์</span></label>
      <div class="rooms">${rl.map(roomRow).join('')}</div>
      <div class="rmfoot"><button class="btn sm" data-act="rmAdd">${ms('add')}เพิ่มห้อง</button><span id="rmSum">รวม <b class="num">${fmt(k.nightCap)}</b> บาท/คืน · ${k.rooms} ห้อง</span></div>
      <label class="ckl" style="margin-top:8px"><input type="checkbox" id="f-hsk" data-fchk="hotelSkipOn" ${f.hotelSkipOn !== false && (f.hotelSkipOn || (f.hotelSkip || []).length) ? 'checked' : ''}> ไม่เบิกค่าที่พักบางคืน (เช่น ไปพักร่วมกับทีมทริปอื่น)</label>
      ${f.hotelSkipOn !== false && (f.hotelSkipOn || (f.hotelSkip || []).length) ? `<div class="hotelover"><div class="chips" id="f-hsd" style="margin-bottom:8px">${Array.from({ length: k.nights }, (_, i) => addDays(f.go, i)).map((x) => `<button type="button" class="chip ${k.skip.includes(x) ? 'on' : ''}" data-act="hskip" data-v="${x}">${k.skip.includes(x) ? ms('block', 'style="font-size:15px;vertical-align:-3px"') : ''}คืน ${dt(x)}</button>`).join('')}</div>
        <small style="color:var(--sub);display:block;margin-bottom:8px">แตะคืนที่ <b>ไม่เบิก</b> · เบิกค่าที่พัก ${k.paidNights} คืน${k.skip.length ? ` · ไม่เบิก ${k.skip.length} คืน` : ''}</small>
        <div class="fgrid"><div class="field"><label for="f-hsw">เหตุผล</label><input class="inp" id="f-hsw" data-f="hotelSkipWhy" value="${esc(f.hotelSkipWhy || '')}" placeholder="เช่น พักร่วมกับทีมทริป A"></div><div class="field"><label for="f-hsr">ทริปที่พักร่วม (ถ้ามี)</label><input class="inp" id="f-hsr" data-f="hotelSkipRef" value="${esc(f.hotelSkipRef || '')}" placeholder="เช่น TRV-2611-030"></div></div></div>` : ''}</div>` : '';
  const extras = `<div class="field full"><label>ค่าใช้จ่ายอื่น (ถ้ามี) · ตอนเคลียร์ต้องแนบใบเสร็จทุกรายการ</label><div class="items">${f.extras.map((e, i) => X && i < f.lockEx ? `<div class="irow"><span>${esc(e.desc)} <span class="pill p-mute">เดิม</span></span><span style="color:var(--sub)">${esc(e.cat)}</span><b class="num" style="text-align:right">${fmt(e.amount)}</b><span></span></div>` : `<div class="irow"><input class="inp" id="f-exd-${i}" data-ex="${i}:desc" value="${esc(e.desc)}" placeholder="รายการ เช่น ค่าทางด่วน"><select class="sel" id="f-exc-${i}" data-ex="${i}:cat">${ST.settings.cats.map((c) => `<option ${c === e.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select><input class="inp num" type="number" id="f-exa-${i}" data-ex="${i}:amount" value="${esc(e.amount)}" placeholder="บาท"><button class="xbtn" data-act="exDel" data-v="${i}" aria-label="ลบรายการ">${ms('close', 'style="font-size:18px"')}</button></div>`).join('')}
      <button class="btn sm" style="align-self:flex-start" data-act="exAdd">${ms('add')}เพิ่มค่าใช้จ่ายอื่น</button></div></div>`;
  return `${cur && cur.returnNote && cur.status === 'returned' ? `<div class="banner warn" style="margin-bottom:12px">${ms('edit_note')}<span>admin ส่งกลับให้แก้: <b>${esc(cur.returnNote)}</b></span></div>` : ''}
    <div class="grid g2"><div class="card"><div class="fgrid">${staffSel}${trav}
      <div class="field full"><label for="f-title">งาน</label><input class="inp" id="f-title" data-f="title" placeholder="เช่น ติดตั้งเครื่องคัดสี" value="${esc(f.title)}" ${X ? 'readonly' : ''}></div>
      <div class="field"><label for="f-go">วันไป</label><input class="inp" type="date" id="f-go" data-f="go" value="${f.go}" ${X ? 'readonly' : ''}></div>
      <div class="field"><label for="f-back">วันกลับ${X ? ' (ขยายได้)' : ''}</label><input class="inp" type="date" id="f-back" data-f="back" value="${f.back}" ${X ? `min="${f.backMin}"` : ''}></div>
      ${stops}${kmBox}${carBox(f, k)}
      ${hotel || '<div id="hotelField" hidden></div>'}${extras}
      <div class="field full"><label>อัตราที่ใช้ ${ms('lock', 'style="font-size:15px;vertical-align:-3px"')} <span style="font-weight:400">ตั้งโดย admin</span></label><div class="lockrates">${(f.car || 'fuel') === 'ev' ? `<span>รถไฟฟ้าวิ่งได้</span><b>${s.kmPerKwh || 6} กม./kWh</b><span>ค่าไฟชาร์จ</span><b>${f.priceEv} บาท/kWh</b>` : (f.car || 'fuel') === 'fuel' ? `<span>อัตราสิ้นเปลือง</span><b>${s.kmPerL} กม./ลิตร</b><span>ราคาน้ำมัน</span><b>${f.price} บาท/ลิตร</b>` : ''}<span>เบี้ยเลี้ยง</span><b>${fmt(s.allowance)} บาท/คน/วัน</b><span>ที่พัก</span><b>${fmt(s.hotel)} บาท/ห้อง/คืน</b></div></div>
    </div></div>
    <div class="card calc"><div id="calcBody"><h3>${ms('calculate')}ยอดที่ขอเบิก<span class="r">${k.ddays} วัน ${k.nights} คืน · ${k.people} คน</span></h3><div class="lines">
      ${carRow({ car: k.car, km: k.km, kmPer: k.kmPer, price: k.price, carWhy: f.carWhy, fuel: k.fuel }, s)}
      <div><span>เบี้ยเลี้ยง<br><span class="f">${k.people} คน × ${k.ddays} วัน × ${fmt(s.allowance)}</span></span><b>${fmt(k.allowance)}</b></div>
      <div><span>ที่พัก<br><span class="f">${k.paidNights} คืน × ${roomsLine(k.roomRates)}${k.roomOver && k.paidNights ? ' <span class="overpill">มีห้องเกินเกณฑ์</span>' : ''}${k.skip.length ? `<br>ไม่เบิก ${k.skip.length} คืน` : ''}</span></span><b>${fmt(k.hotel)}</b></div>
      ${k.extras ? `<div><span>ค่าใช้จ่ายอื่น</span><b>${fmt(k.extras)}</b></div>` : ''}</div>
      ${X ? `<div class="lines" style="margin-top:8px"><div><span>ยอดใหม่ทั้งทริป</span><b>${fmt(k.total)}</b></div><div><span>หัก ยอดที่ได้รับแล้ว</span><b>−${fmt(f.prevTotal)}</b></div></div><div class="diffbox ${k.total - f.prevTotal > 0 ? 'topup' : 'even'}" style="margin:12px 0 14px"><span>ขอเงินเพิ่ม (ต่อทริป)</span><b>${fmt(Math.max(0, k.total - f.prevTotal))} บาท</b></div>${k.total < f.prevTotal ? '<p class="formula" style="color:var(--bad);margin:0 0 10px">ยอดใหม่น้อยกว่าเดิม · ต่อทริปใช้เพิ่มรายการเท่านั้น</p>' : ''}</div>
      <div class="field" style="margin-bottom:10px"><label for="f-note">เหตุผลที่ต่อทริป</label><input class="inp" id="f-note" data-f="note" value="${esc(f.note || '')}" placeholder="เช่น ลูกค้าขอให้แวะอีกโรงสี"></div>` : `<div style="display:flex;justify-content:space-between;align-items:baseline;margin:12px 0 14px"><span>รวม</span><span class="big">${fmt(k.total)}</span></div></div>`}
      <button class="btn pri block" data-act="submitReq">${ms('send')}${X ? 'ส่งคำขอต่อทริป' : f.editNo ? (isAdmin() && f.staffId !== ST.me.id ? 'บันทึกการแก้ไข' : 'ส่งใหม่ให้ admin') : 'ส่งคำขอให้ admin'}</button>
      <button class="btn ghost block" data-act="cancelForm" style="margin-top:6px">ยกเลิก</button>
      <p class="formula" style="margin:10px 0 0">${X ? 'admin อนุมัติแล้วจ่ายส่วนเพิ่มจากเงินสำรองจ่าย หรือโอนผ่านใบเสนอ CEO · ระหว่างรอ ยังส่งเคลียร์ไม่ได้' : 'admin ตรวจและอนุมัติ แล้วจ่ายเงินสำรองจ่ายหรือโอนเข้าบัญชีผู้รับเงิน'}</p></div></div>`;
}

// ---------- รายละเอียดใบ (drawer) ----------
function openDrawer(html) { $('#drawer').innerHTML = html; $('#drawer').classList.add('on'); $('#scrim').classList.add('on'); }
function closeDrawer() { $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on'); ST.openNo = null; ST.ceoBack = null; }
const fileBtn = (f, label) => f ? `<button class="btn sm" data-act="fileView" data-v="${esc(f.path)}">${ms(f.type === 'application/pdf' ? 'picture_as_pdf' : 'image')}${esc(label || f.name || 'ไฟล์')}</button>` : '';
function drawDoc(no) {
  const d = doc(no); if (!d) { closeDrawer(); return; }
  if (d.type && d.type !== 'TRV') { ST.openNo = no; drawOther(d); return; }
  ST.openNo = no; const p = d.plan, me = ST.me.id, lead = d.staffId === me, s = set();
  const lines = `<div class="lines">${carRow(p, s)}
      <div><span>เบี้ยเลี้ยง<br><span class="f">${p.people} คน × ${p.days} วัน</span></span><b>${fmt(p.allowance)}</b></div>
      <div><span>ที่พัก<br><span class="f">${p.paidNights != null ? p.paidNights : p.nights} คืน × ${roomsLine(roomRatesOf(p))}${p.hotelOver || (p.roomList || []).some((r) => r.over) ? ' <span class="overpill">เกินเกณฑ์</span>' : ''}${roomWhy(p) ? `<br>${roomWhy(p)}` : ''}${skipText(p) ? `<br>${skipText(p)}` : ''}</span></span><b>${fmt(p.hotel)}</b></div>
      ${(p.extras || []).map((e) => `<div><span>${esc(e.desc)}<br><span class="f">${esc(e.cat)}</span></span><b>${fmt(e.amount)}</b></div>`).join('')}
      <div class="tot"><span>ยอดเบิก</span><b>${fmt(d.requested)}</b></div></div>`;
  const km = d.kmCalc != null && d.kmSrc === 'est' ? `<div class="banner warn">${ms('route')}<span>ระยะทางประมาณจากเส้นตรง ${fmt(d.kmCalc)} กม. (บริการแผนที่ใช้ไม่ได้ตอนส่ง) · ขอ <b>${fmt(p.km)}</b> กม.${d.kmReason ? ` · ${esc(d.kmReason)}` : ''} · ตรวจก่อนอนุมัติ</span></div>` : d.kmCalc != null ? (d.kmReason ? `<div class="banner warn">${ms('route')}<span>ระบบคำนวณ <b>${fmt(d.kmCalc)}</b> กม. · ขอ <b>${fmt(p.km)}</b> กม. · เหตุผล: ${esc(d.kmReason)}</span></div>` : '') : `<div class="banner info">${ms('route')}<span>ระยะทางกรอกเอง ${fmt(p.km)} กม.${d.kmReason ? ` · ${esc(d.kmReason)}` : ''}</span></div>`;
  const act = actionsFor(d, lead) + (isCust() && ST.trialMode ? `<div style="border-top:1px dashed var(--line);padding-top:10px"><button class="btn block" style="color:var(--bad);border-color:var(--bad)" data-act="delAsk">${ms('delete_forever')}ลบใบนี้ (โหมดทดลอง)</button><div id="delBox"></div></div>` : '');
  const mapBtn = d.routePts ? `<a class="btn sm" href="${gmLink(d.routePts)}" target="_blank" rel="noopener">${ms('map')}เปิดเส้นทางใน Google Maps</a>` : '';
  const actual = d.actual && !d.tripCancelled ? `<div class="card"><h3>${ms('fact_check')}ผลเคลียร์</h3><div class="lines"><div><span>${p.car === 'ev' ? 'ค่าชาร์จจริง' : p.car === 'none' ? 'น้ำมัน/ชาร์จจริง' : 'น้ำมันจริง'}${fuelNote(d.actual, p) ? `<br><span class="f">${fuelNote(d.actual, p)}</span>` : ''}</span><b>${fmt(d.actual.fuel)}</b></div><div><span>เบี้ยเลี้ยง ${d.actual.people} คน × ${d.actual.days} วัน</span><b>${fmt(d.actual.allowance)}</b></div><div><span>ที่พัก ${d.actual.nights} คืน${d.actual.hotelExcess > 0 ? `<br><span class="f">เกินที่อนุมัติ ${fmt(d.actual.hotelExcess)} · ${d.actual.hotelExApproved ? 'อนุมัติแล้ว' : 'ไม่คืนส่วนนี้'}</span>` : ''}</span><b>${fmt(d.actual.hotel)}</b></div>${(d.actual.extras || []).map((e) => `<div><span>${esc(e.desc)}${e.why ? `<br><span class="f">ไม่มีใบเสร็จ: ${esc(e.why)}</span>` : ''}</span><b>${fmt(e.counted)}</b></div>`).join('')}${addLines(d.actual)}<div class="tot"><span>ใช้จริง</span><b>${fmt(d.actual.total)}</b></div></div>
      ${d.payouts ? payoutsHtml(d) : `<div class="diffbox ${d.diff < 0 ? 'refund' : d.diff > 0 ? 'topup' : 'even'}" style="margin-top:10px"><span>${d.diff < 0 ? 'ทีมงานคืนเงิน' : d.diff > 0 ? 'บริษัทจ่ายเพิ่ม' : 'พอดี'}</span><b>${fmt(Math.abs(d.diff))} บาท</b></div>`}
      ${(d.actual.files || []).length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${d.actual.files.map((f, i) => fileBtn(f, `ใบเสร็จ ${i + 1}`)).join('')}</div>` : ''}</div>` : '';
  const pay = d.payment ? `<div class="lines" style="margin-top:6px"><div><span>โอนเมื่อ ${dt(d.payment.date)} · ${esc(d.payment.bank)}${d.payment.batch ? ` · ${esc(d.payment.batch)}` : ''}${d.payment.bankChanged ? ' <span class="pill p-pending">บัญชีเพิ่งเปลี่ยน · ยืนยันแล้ว</span>' : ''}</span>${fileBtn(d.payment.slip, 'สลิป')}</div></div>` : '';
  openDrawer(`<div class="dh"><div><div style="display:flex;gap:8px;align-items:center"><span class="tpill t-TRV">TRV</span>${statusPill(d)}</div><h2 class="num">${d.no}</h2></div><button class="btn sm ghost x" data-act="closeDrawer" aria-label="ปิด">${ms('close')}</button></div>
    <div class="db">${d.batch ? `<div class="banner info">${ms('approval')}<span>อยู่ในใบเสนอ CEO <b class="num">${esc(d.batch)}</b> · ${BSTAGE_PILL[d.batchStage] || 'รอขั้นตอนโอน'}</span></div>` : ''}${preClearCard(d)}${tripBanners(d)}${d.ceoNote && !d.batch && ['approve', 'topup'].includes(d.status) ? `<div class="banner warn">${ms('edit_note')}<span>CEO: <b>${esc(d.ceoNote)}</b> · กลับมารอเข้าใบเสนอใหม่</span></div>` : ''}
      ${d.returnNote && d.status === 'returned' ? `<div class="banner warn">${ms('edit_note')}<span>ส่งกลับให้แก้: <b>${esc(d.returnNote)}</b></span></div>` : ''}
      ${d.rejectNote && d.status === 'rejected' ? `<div class="banner bad">${ms('block')}<span>${d.cancelled ? 'ยกเลิก' : 'ไม่อนุมัติ'}: <b>${esc(d.rejectNote)}</b></span></div>` : ''}
      ${d.clearReturn && d.status === 'open' ? `<div class="banner warn">${ms('edit_note')}<span>ส่งเคลียร์กลับให้แก้: <b>${esc(d.clearReturn)}</b></span></div>` : ''}
      <div class="card"><b style="font-size:16px">${esc(d.title)}</b><dl class="kv" style="margin-top:8px"><dt>ผู้รับเงิน</dt><dd>${esc(d.staffName)}</dd><dt>ผู้เดินทาง</dt><dd>${d.travelers.map((t) => esc(t.name)).join(', ')}</dd><dt>วันที่</dt><dd>${dRange(d.go, d.back)} (${p.days} วัน ${p.nights} คืน)</dd>${p.veh ? `<dt>รถที่ใช้</dt><dd>${vehHtml(p)}</dd>` : ''}<dt>สถานที่</dt><dd>${d.stops.length} แห่ง · ${fmt(p.km)} กม. ไป-กลับ</dd><dt>จ่ายโดย</dt><dd>${d.paidFrom === 'PC' ? 'เงินสำรองจ่าย' : d.paidFrom === 'BANK' ? 'โอนเข้าบัญชี' : '—'}</dd></dl>${pay}</div>
      ${partsCard(d)}${extCards(d)}${voucherBtn(d)}${recDocBtn(d)}${pcRptBtn(d)}
      ${routeCard(d, mapBtn)}${km}<div class="card"><h3>${ms('calculate')}ยอดที่ขอเบิก</h3>${lines}</div>${actual}
      <div class="card"><h3>${ms('history')}ความเคลื่อนไหว</h3><ul class="tl">${d.timeline.map((t) => `<li>${esc(t.text)}${t.amt != null ? ` · <b class="num">${fmt(t.amt)}</b>` : ''}<small>${dtTime(t.at)} · ${esc(t.byName)}</small></li>`).join('')}</ul></div>
    </div>${act ? `<div class="df">${act}</div>` : ''}`);
}
function expFilesCard(d) {
  const L = docFiles(d);
  return `<div class="card"><h3>${ms('receipt_long')}บิล / ใบแจ้งหนี้${L.length ? ` <span class="cnt">${L.length}</span>` : ''}</h3>
    ${L.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap">${L.map((f, i) => fileBtn(f, `บิล ${i + 1}`)).join('')}</div>` : `<div class="banner warn" style="margin:0">${ms('receipt')}<span>ยังไม่มีบิล · แนบภายหลังได้</span></div>`}
    ${isAdmin() ? `<div class="field" style="margin-top:10px"><label for="x-files">แนบบิลเพิ่ม (เลือกได้หลายไฟล์ · รูปหรือ PDF)</label><input class="inp" type="file" id="x-files" multiple accept="image/*,application/pdf" style="padding-top:6px"></div><button class="btn block" data-act="expAttach">${ms('attach_file')}แนบบิลเพิ่ม</button>` : ''}</div>`;
}
function tripBanners(d) {
  let h = '';
  if (d.tripCancelled) h += `<div class="banner bad">${ms('event_busy')}<span><b>ยกเลิกทริป</b> · ${esc(d.tripCancelled.note)} · ${esc(d.tripCancelled.byName)} ${dtTime(d.tripCancelled.at)}${d.tripCancelled.paid ? `<br>${d.status === 'refund' ? `<b>${esc(d.staffName)} ต้องคืนเงิน ${fmt(d.tripCancelled.paid)} บาท</b>` : `คืนเงิน ${fmt(d.tripCancelled.paid)} บาทแล้ว`}` : ''}</span></div>`;
  const pp = d.postponed || [];
  if (pp.length && !d.tripCancelled) { const l = pp[pp.length - 1]; h += `<div class="banner info">${ms('event_repeat')}<span>เลื่อนทริป${pp.length > 1 ? ` ${pp.length} ครั้ง · ล่าสุด` : ''} จาก ${dRange(l.fromGo, l.fromBack)} → <b>${dRange(l.go, l.back)}</b> · ${esc(l.note)}</span></div>`; }
  return h;
}
/** ผลเคลียร์ก่อนโอน (ยังไม่ได้โอน) */
function preClearCard(d) {
  const c = d.preClear; if (!c || d.status !== 'approve') return '';
  const a = c.actual || {}, p = d.plan || {};
  return `<div class="card"><h3>${ms('fact_check')}เคลียร์ก่อนโอนแล้ว</h3><div class="lines">
    <div><span>${p.car === 'ev' ? 'ค่าชาร์จจริง' : 'น้ำมันจริง'}${fuelNote(a, p) ? `<br><span class="f">${fuelNote(a, p)}</span>` : ''}</span><b>${fmt(a.fuel)}</b></div><div><span>เบี้ยเลี้ยง ${a.people} คน × ${a.days} วัน</span><b>${fmt(a.allowance)}</b></div>
    ${a.nights ? `<div><span>ที่พัก ${a.nights} คืน</span><b>${fmt(a.hotel)}</b></div>` : ''}${(a.extras || []).map((e) => `<div><span>${esc(e.desc)}</span><b>${fmt(e.counted)}</b></div>`).join('')}${addLines(a)}
    <div class="tot"><span>ใช้จริง</span><b>${fmt(a.total)}</b></div></div>
    <div class="diffbox even" style="margin-top:10px"><span>จะโอนตามยอดจริง (ขอไว้ ${fmt(c.requestedOrig)})</span><b>${fmt(d.requested)} บาท</b></div>
    <p class="formula" style="margin:8px 0 0">โอนเสร็จแล้วปิดใบอัตโนมัติ ไม่ต้องเคลียร์อีก · เคลียร์โดย ${esc(c.byName)} ${dtTime(c.at)}</p>
    ${(a.files || []).length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${a.files.map((f, i) => fileBtn(f, `ใบเสร็จ ${i + 1}`)).join('')}</div>` : ''}</div>`;
}
/** admin: เลื่อนทริป / ยกเลิกทริป / จ่ายเงินสำรองจ่ายแทนการโอน (ฟอร์มเปิดใน #tripBox) */
/** รอบ 10: เปลี่ยนช่องทางจ่าย (โอน ⇄ เงินสำรองจ่าย) — ไม่จ่ายทันที ยังต้องผ่านใบเสนอ CEO */
/** รอบ 12: ส่วนต่างหลังเคลียร์ต้องผ่าน CEO ไหม (ตรงกับ backend topupNeedCeo) */
const topupNeedCeo = (amt) => { const s = set(); if (s.topupCeo === false) return false; const lim = Number(s.topupNoCeo) || 0; return !(lim > 0 && amt <= lim); };
const topupCeoNote = (amt) => topupNeedCeo(amt) ? 'ส่วนต่างเข้าใบเสนอ CEO ก่อนทุกช่องทาง' : 'ไม่ต้องผ่าน CEO · เงินสำรองจ่าย = จ่ายทันทีตอนยืนยัน · โอน = ไปที่ COO เลย';
/** รอบ 11: ส่วนต่างแยกจ่ายรายคน (payouts) */
function payoutsHtml(d) {
  const ad = isAdmin();
  const row = (p) => `<div class="po-row"><span class="po-n"><b>${esc(p.name)}</b><small>${p.staffId === d.staffId ? 'ผู้รับเงิน · ส่วนต่าง' : 'สำรองจ่ายระหว่างทริป'} · ${p.via === 'PC' ? 'เงินสำรองจ่าย' : 'โอน'}</small></span><b class="num">${fmt(p.amount)}</b>
    ${p.paid ? `<span class="pill p-closed">${p.paid.src === 'PC' ? 'จ่ายแล้ว' : 'โอนแล้ว'} ${dt(p.paid.date)}</span>${p.paid.slip ? fileBtn(p.paid.slip, 'สลิป') : ''}` : p.batch ? `<span class="pill p-pending">อยู่ใน ${esc(p.batch)}</span>` : `<span class="pill p-pending">รอเข้าใบเสนอ</span>`}
    ${ad && !p.paid ? `<button class="btn sm ghost" data-act="tripAsk" data-v="po:${esc(d.no)}:P:${esc(p.staffId)}">${ms('swap_horiz')}ช่องทาง</button>` : ''}</div>`;
  return `${d.diff < 0 ? `<div class="diffbox refund" style="margin-top:10px"><span>${esc(d.staffName)} คืนเงิน${d.settle ? ' · รับแล้ว' : ''}</span><b>${fmt(-d.diff)} บาท</b></div>` : ''}
    <div class="po-box"><b>${ms('payments')}บริษัทจ่ายเพิ่มรายคน</b>${d.payouts.map(row).join('')}</div><div id="tripBox"></div>`;
}
const poLeft = (d) => (Array.isArray(d.payouts) ? d.payouts.filter((p) => !p.paid) : []);
const topupLeft = (d) => (d.payouts ? poLeft(d).reduce((t, p) => t + p.amount, 0) : d.diff || 0);
const waitingPay = (d) => !d.cancelled && ((d.status === 'approve' && !d.batch) || (d.status === 'topup' && !d.payouts && !d.batch) || poLeft(d).some((p) => !p.batch));
const docVia = (d) => ((d.status === 'topup' ? d.settleSrc : d.paidFrom) === 'PC' ? 'PC' : 'BANK');
function payPcInfo(d) {
  // รอบ 12: เปลี่ยนเป็นเงินสำรองจ่าย = จ่ายทันที (ยกเว้นส่วนต่างหลังเคลียร์ที่ยังต้องผ่าน CEO)
  // รอบ 15: ใบเดินทาง (รอจ่ายเงินเบิก) และเงินต่อทริป เปลี่ยนเป็นเงินสำรองจ่ายแล้วยังต้องผ่าน CEO (ไม่จ่ายทันที)
  const mk = (id, amount, batch, via, ext) => { const to = via === 'PC' ? 'BANK' : 'PC', now = to === 'PC' && !ext && !((d.type || 'TRV') === 'TRV' && d.status === 'approve') && !(d.status === 'topup' && topupNeedCeo(amount)); return { id, amount, batch, via, to, ext, now, label: `${ext ? 'เงินต่อทริป: ' : ''}${now ? 'จ่ายเงินสำรองจ่ายทันที' : to === 'PC' ? 'เปลี่ยนเป็นจ่ายเงินสำรองจ่าย' : 'เปลี่ยนเป็นโอนเข้าบัญชี'}` }; };
  if (d.status === 'open' && d.extPay) return mk(d.no + ':EXT', d.extPay.amount, d.extPay.batch, d.extPay.via === 'PC' ? 'PC' : 'BANK', true);
  if (!d.cancelled && (d.status === 'approve' || (d.status === 'topup' && !d.payouts))) return mk(d.no, d.status === 'topup' ? d.diff : d.requested, d.batch, docVia(d), false);
  return null;
}
/** รอบ 14: ปุ่มปรับยอดต่อทริป (admin) · ถ้าย้ายไปจ่ายเงินสำรองจ่ายแล้ว (paid) จะไม่มี extPay ปุ่มก็ไม่ขึ้น */
function xadjBtn(d) {
  if ((d.type || 'TRV') !== 'TRV' || d.status !== 'open' || d.cancelled || !(d.extReq || d.extPay)) return '';
  const n = ((d.extReq ? d.extReq.adjusts : ((d.ext || [])[(d.ext || []).length - 1] || {}).adjusts) || []).length;
  return `<button class="btn block" data-act="tripAsk" data-v="xadj">${ms('tune')}ปรับยอดต่อทริป${n ? ` (ปรับแล้ว ${n} ครั้ง)` : ''}</button>`;
}
function tripTools(d) {
  const trv = (d.type || 'TRV') === 'TRV', canTrip = trv && !d.cancelled && ['approve', 'open'].includes(d.status) && !d.extReq;
  const pc = payPcInfo(d);
  if (!canTrip && !pc) return '';
  return `<div class="triptools">${canTrip && !d.preClear && !d.extPay ? `<button class="btn" data-act="tripAsk" data-v="post">${ms('event_repeat')}เลื่อนทริป</button>` : ''}${canTrip ? `<button class="btn tcancel" data-act="tripAsk" data-v="cancel">${ms('event_busy')}ยกเลิกทริป</button>` : ''}${pc ? `<button class="btn" data-act="tripAsk" data-v="pc">${ms(pc.to === 'PC' ? 'savings' : 'account_balance')}${pc.label}</button>` : ''}</div><div id="tripBox"></div>`;
}
function tripForm(d, kind) {
  if (kind === 'adj') { const p = d.plan, orig = p.fuelAdj ? p.fuelAdj.from : p.fuel;
    return `<div class="tform"><b>ปรับยอดก่อนโอน</b><small>แก้ค่าน้ำมันที่จะโอนให้ (เช่น เผื่อขับเข้าที่พัก) · ไม่ต้องใส่ลิตร ไม่ต้องแนบบิล · ทริปยังไม่จบก็ปรับได้</small>
      <dl class="kv"><dt>ค่าน้ำมันจากระยะทาง</dt><dd class="num">${fmt(orig)}</dd>${p.fuelAdj ? `<dt>ปรับไว้ล่าสุด</dt><dd class="num">${fmt(p.fuel)}</dd>` : ''}<dt>ยอดเบิกตอนนี้</dt><dd class="num"><b>${fmt(d.requested)}</b></dd></dl>
      <div class="fgrid"><div class="field"><label for="tp-fuel">ค่าน้ำมันที่จะโอน (บาท)</label><input class="inp num" type="number" id="tp-fuel" value="${esc(p.fuel)}" data-base="${d.requested - p.fuel}"></div><div class="field"><label>ยอดใหม่ที่จะโอน</label><div class="inp ro num" id="tp-new">${fmt(d.requested)}</div></div></div>
      <div class="field"><label for="tp-note">เหตุผล</label><input class="inp" id="tp-note" placeholder="เช่น เผื่อขับเข้าที่พัก ไป-กลับ"></div>
      ${d.batch ? `<div class="banner warn">${ms('print')}<span>อยู่ในใบเสนอ <b class="num">${esc(d.batch)}</b> ที่รอ CEO เซ็น · ระบบแก้ยอดให้ <b>ต้องพิมพ์ใบเสนอใหม่</b></span></div>` : ''}
      <div class="banner info">${ms('info')}<span>โอนแล้ว ${esc(d.staffName)} ยังต้อง<b>เคลียร์ตอนจบทริปตามปกติ</b> (ใส่ลิตร + แนบบิล) ใช้ไม่หมดคืนส่วนที่เหลือ</span></div>
      <button class="btn pri block" data-act="tripGo" data-v="adj">${ms('tune')}ยืนยันปรับยอด</button></div>`; }
  if (kind === 'xadj') { // รอบ 14: ปรับค่าน้ำมันส่วนเพิ่มของต่อทริป (รออนุมัติ / อนุมัติแล้วยังไม่โอน)
    const req = d.extReq, e = req || (d.ext || [])[(d.ext || []).length - 1] || {}, cur = Number(e.diff && e.diff.fuel) || 0, amt = req ? req.amount : (d.extPay ? d.extPay.amount : 0), bno = !req && d.extPay ? d.extPay.batch : null;
    return `<div class="tform"><b>ปรับยอดต่อทริป</b><small>แก้ค่าน้ำมันส่วนเพิ่มของการต่อทริป ${req ? 'ก่อนอนุมัติ' : 'ก่อนโอน'} · ไม่ต้องใส่ลิตร ไม่ต้องแนบบิล</small>
      <dl class="kv"><dt>ค่าน้ำมันส่วนเพิ่มตอนนี้</dt><dd class="num">${fmt(cur)}</dd><dt>ยอดต่อทริปตอนนี้</dt><dd class="num"><b>${fmt(amt)}</b></dd></dl>
      <div class="fgrid"><div class="field"><label for="tp-fuel">ค่าน้ำมันส่วนเพิ่ม (บาท)</label><input class="inp num" type="number" id="tp-fuel" value="${esc(cur)}" data-base="${amt - cur}"></div><div class="field"><label>ยอดต่อทริปใหม่</label><div class="inp ro num" id="tp-new">${fmt(amt)}</div></div></div>
      <div class="field"><label for="tp-note">เหตุผล</label><input class="inp" id="tp-note" placeholder="เช่น ระยะทางจริงไกลกว่าที่คำนวณ"></div>
      ${bno ? `<div class="banner warn">${ms('print')}<span>อยู่ในใบเสนอ <b class="num">${esc(bno)}</b> ที่รอ CEO เซ็น · ระบบแก้ยอดให้ <b>ต้องพิมพ์ใบเสนอใหม่</b> (ถ้า CEO อนุมัติแล้วจะปรับไม่ได้)</span></div>` : ''}
      <button class="btn pri block" data-act="tripGo" data-v="xadj">${ms('tune')}ยืนยันปรับยอดต่อทริป</button></div>`; }
  if (kind && kind.startsWith('po:')) { const p = (d.payouts || []).find((x) => `${d.no}:P:${x.staffId}` === kind.slice(3)) || {};
    return `<div class="tform"><b>เปลี่ยนช่องทางจ่าย · ${esc(p.name)} ${fmt(p.amount)}</b><div class="field"><label for="tp-via">ช่องทาง</label><select class="sel" id="tp-via"><option value="BANK" ${p.via !== 'PC' ? 'selected' : ''}>โอนเข้าบัญชี</option><option value="PC" ${p.via === 'PC' ? 'selected' : ''}>เงินสำรองจ่าย (admin จ่ายเงินสด)</option></select></div>
      <div class="field"><label for="tp-note">หมายเหตุ (ถ้ามี)</label><input class="inp" id="tp-note"></div><button class="btn pri block" data-act="tripGo" data-v="${esc(kind)}">${ms('swap_horiz')}บันทึก</button></div>`; }
  if (kind === 'post') return `<div class="tform"><b>เลื่อนทริป</b><small>เดิม ${dRange(d.go, d.back)} (${d.plan.days} วัน) · จำนวนวันเท่าเดิม ยอดเท่าเดิม ไม่ต้องเสนอ CEO ใหม่</small>
    <div class="fgrid"><div class="field"><label for="tp-go">ไปวันที่ใหม่</label><input class="inp" type="date" id="tp-go" min="${todayTH()}" value="${d.go >= todayTH() ? d.go : todayTH()}" data-back-of="${d.go}|${d.back}"></div><div class="field"><label>กลับ (คำนวณให้)</label><div class="inp ro" id="tp-back">${dt(d.back)}</div></div></div>
    <div class="field"><label for="tp-note">เหตุผล</label><input class="inp" id="tp-note" placeholder="เช่น ลูกค้าขอเลื่อนติดตั้ง"></div>
    <p class="formula" style="margin:0">หลังเลื่อน: ที่พักและกำหนดเคลียร์นับตามวันใหม่ · แจ้งเตือนผู้เดินทาง · บันทึกในประวัติให้ CEO เห็น</p>
    <button class="btn pri block" data-act="tripGo" data-v="post">${ms('event_repeat')}ยืนยันเลื่อนทริป</button></div>`;
  if (kind === 'cancel') {
    const paid = d.status === 'open', refund = paid ? d.requested - (d.extPay ? d.extPay.amount : 0) : 0;
    const where = paid ? `<div class="banner warn">${ms('undo')}<span>โอนเงินไปแล้ว · ใบจะเป็น <b>"ยกเลิกทริป · รอคืนเงิน"</b> ${esc(d.staffName)} ต้องคืน <b class="num">${fmt(refund)}</b> บาท${d.extPay && d.extPay.batch ? ` · เงินต่อทริปที่ยังไม่โอนถูกถอดจาก ${esc(d.extPay.batch)}` : ''}</span></div>`
      : d.batch ? `<div class="banner warn">${ms('info')}<span>อยู่ในใบเสนอ <b class="num">${esc(d.batch)}</b>${d.batchStage && d.batchStage !== 'ceo' ? ' (CEO อนุมัติแล้ว)' : ''} · ระบบจะ<b>ถอดเฉพาะใบนี้</b>ออก รายการอื่นเดินต่อตามปกติ</span></div>`
      : `<p class="formula" style="margin:0">ยังไม่ได้โอนเงิน · ใบจะปิดเป็น "ยกเลิก"</p>`;
    return `<div class="tform"><b class="tbad">ยกเลิกทริป</b>${where}<div class="field"><label for="tp-note">เหตุผล (บังคับ)</label><input class="inp" id="tp-note" placeholder="เช่น ลูกค้ายกเลิกงาน"></div>
      <button class="btn danger block" data-act="tripGo" data-v="cancel">${ms('event_busy')}ยืนยันยกเลิกทริป</button></div>`;
  }
  const pc = payPcInfo(d), bal = ST.trv.pcBalance, short = pc.to === 'PC' ? pc.amount - bal : 0;
  return `<div class="tform"><b>${pc.label}</b><dl class="kv"><dt>จ่ายให้</dt><dd>${esc(d.type === 'EXP' ? (d.payee || '—') : d.staffName)}</dd><dt>ยอด</dt><dd class="num"><b>${fmt(pc.amount)}</b></dd><dt>ช่องทาง</dt><dd>${pc.via === 'PC' ? 'เงินสำรองจ่าย' : 'โอนเข้าบัญชี'} → <b>${pc.to === 'PC' ? 'เงินสำรองจ่าย' : 'โอนเข้าบัญชี'}</b></dd>${pc.to === 'PC' ? `<dt>เงินสำรองจ่าย</dt><dd class="num">เหลือ ${fmt(bal)}</dd>` : ''}</dl>
    <div class="banner info">${ms('info')}<span>${pc.now ? `${pc.batch ? `ถอดออกจากใบเสนอ <b class="num">${esc(pc.batch)}</b> (COO ไม่ต้องโอน) · ` : ''}จ่ายเงินสดทันที ไม่ต้องผ่าน CEO · ตัดยอดเงินสำรองจ่าย` : `${pc.batch ? `เปลี่ยนในใบเสนอ <b class="num">${esc(pc.batch)}</b> ได้เลย ยอดเท่าเดิม ไม่ต้องให้ CEO อนุมัติใหม่` : 'รายการยังต้องเข้าใบเสนอ CEO ตามปกติ'} · ${pc.to === 'PC' ? 'CEO อนุมัติแล้ว admin จ่ายเงินสดและกด "จ่ายเงินสำรองจ่ายแล้ว" ในใบเสนอ' : 'COO โอนตามปกติ'}`}</span></div>
    ${short > 0 ? `<div class="banner warn">${ms('error')}<span>เงินสำรองจ่ายไม่พอ ขาด <b class="num">${fmt(short)}</b> บาท · ${pc.now ? 'เติมเงินสำรองจ่ายก่อน' : 'เติมก่อนถึงเวลาจ่าย'}</span></div>` : ''}
    <div class="field"><label for="tp-note">หมายเหตุ (ถ้ามี)</label><input class="inp" id="tp-note" placeholder="เช่น ต้องออกเดินทางพรุ่งนี้เช้า"></div>
    <button class="btn pri block" data-act="tripGo" data-v="pc" ${pc.now && short > 0 ? 'disabled' : ''}>${ms(pc.to === 'PC' ? 'savings' : 'account_balance')}ยืนยัน${pc.label.replace(/^เงินต่อทริป: /, '')}</button></div>`;
}
document.addEventListener('input', (e) => { if (e.target.id === 'tp-fuel') { const n = $('#tp-new'); if (n) n.textContent = fmt((Number(e.target.dataset.base) || 0) + (Number(e.target.value) || 0)); return; } if (e.target.id !== 'tp-go') return; const [g, bk] = (e.target.dataset.backOf || '').split('|'); const v = e.target.value; if (!v || !g) return; $('#tp-back').textContent = dt(addDays(bk, Math.round((Date.parse(v) - Date.parse(g)) / 864e5))); });
/** ปุ่มเคลียร์ก่อนโอน (admin): ใบเดินทางอนุมัติแล้ว ยังไม่โอน ทริปจบแล้ว และใบเสนอยังไม่ผ่าน CEO */
/** รอบ 11: "ปรับยอดก่อนโอน" แทน "เคลียร์ก่อนโอน" (ใบที่เคลียร์ก่อนโอนแบบเดิมไว้แล้ว ยังแก้ผลได้) */
function preClearBtn(d) {
  if ((d.type || 'TRV') !== 'TRV' || d.status !== 'approve' || d.cancelled) return '';
  if (!d.preClear) return d.batch && d.batchStage && d.batchStage !== 'ceo' ? `<p class="formula" style="margin:0">${ms('lock', 'style="font-size:15px;vertical-align:-3px"')} ใบเสนอ ${esc(d.batch)} ผ่าน CEO แล้ว ปรับยอดไม่ได้</p>` : `<button class="btn block" data-act="tripAsk" data-v="adj">${ms('tune')}ปรับยอดก่อนโอน${d.adjusts && d.adjusts.length ? ` (ปรับแล้ว ${d.adjusts.length} ครั้ง)` : ''}</button>`;
  if (String(d.back) > todayTH()) return '';
  if (d.batch && d.batchStage && d.batchStage !== 'ceo') return d.preClear ? '' : `<p class="formula" style="margin:0">${ms('lock', 'style="font-size:15px;vertical-align:-3px"')} ใบเสนอ ${esc(d.batch)} ผ่าน CEO แล้ว แก้ยอดไม่ได้ · ถ้าใช้จริงไม่ตรง ให้เคลียร์หลังโอนแบบเดิม</p>`;
  return `<button class="btn pri block" data-act="openPreClr" data-v="${d.no}">${ms('receipt_long')}${d.preClear ? 'แก้ผลเคลียร์ก่อนโอน' : 'เคลียร์ก่อนโอน'}</button>`;
}
// ===== รอบ 23: ใบเดินทางหลายคน — แบ่งผู้รับเงินรายก้อน · โอนรายคน · ใบสำคัญรับเงิน =====
const LUMP_LABEL = { fuel: 'ค่าน้ำมัน', hotel: 'ค่าที่พัก', extra: 'ค่าใช้จ่ายอื่น' };
/** คำนวณการแบ่ง (เหมือนหลังบ้าน buildParts) — ใช้แสดงตัวอย่างก่อนบันทึก */
function splitCalc(d, sp) {
  const T = d.travelers || [], p = d.plan || {}, ids = new Set(T.map((t) => t.id)), s = {};
  ['fuel', 'hotel', 'extra'].forEach((k) => { s[k] = sp && ids.has(sp[k]) ? sp[k] : d.staffId; });
  const lump = { fuel: p.fuel || 0, hotel: p.hotel || 0, extra: (p.extras || []).reduce((t, e) => t + (Number(e.amount) || 0), 0) }, per = Math.round((p.allowance || 0) / Math.max(1, T.length) * 100) / 100;
  const ppl = ST.trv.people || [];
  const parts = T.map((t) => { const lines = {}; ['fuel', 'hotel', 'extra'].forEach((k) => { if (s[k] === t.id && lump[k] > 0) lines[k] = lump[k]; }); if (per > 0) lines.allowance = per;
    return { staffId: t.id, name: t.name, lines, amount: Object.values(lines).reduce((a, b) => a + b, 0), hasBank: !!(ppl.find((x) => x.id === t.id) || {}).hasBank }; }).filter((x) => x.amount > 0);
  return { split: s, lump, per, parts };
}
const splitEditable = (d) => (d.type || 'TRV') === 'TRV' && (d.travelers || []).length > 1 && !d.cancelled && (d.status === 'submitted' || (d.status === 'approve' && !(d.parts || []).some((p) => p.paid) && (!d.batch || !d.batchStage || d.batchStage === 'ceo')));
function splitBox(d, save) {
  const dr = (ST.splitDraft || (ST.splitDraft = {}))[d.no] || (ST.splitDraft[d.no] = { ...(d.split || {}) }), r = splitCalc(d, dr), T = d.travelers || [];
  const sel = (k) => `<select class="sel" data-split="${k}" aria-label="ผู้รับ${LUMP_LABEL[k]}">${T.map((t) => `<option value="${esc(t.id)}" ${r.split[k] === t.id ? 'selected' : ''}>${esc(t.name)}${t.id === d.staffId ? ' (ผู้ขอเบิก)' : ''}</option>`).join('')}</select>`;
  const row = (k, sub) => r.lump[k] > 0 ? `<div class="spr"><span>${LUMP_LABEL[k]}${sub ? `<small>${sub}</small>` : ''}</span><b class="num">${fmt(r.lump[k])}</b>${sel(k)}</div>` : '';
  const p = d.plan || {};
  return `<div class="card spbox" id="splitBox"><h3>${ms('group')}ผู้รับเงินแต่ละก้อน<span class="r">${T.length} คน</span></h3>
    <p class="formula" style="margin:0 0 6px">เบี้ยเลี้ยงแต่ละคนรับของตัวเอง · เลือกผู้รับเงินค่าน้ำมัน ค่าที่พัก และค่าใช้จ่ายอื่น (ค่าเริ่มต้น = ผู้ขอเบิก)</p>
    ${row('fuel', `${fmt(p.km)} กม.`)}${row('hotel', `${p.paidNights != null ? p.paidNights : p.nights} คืน · ${roomsLine(roomRatesOf(p))}`)}${row('extra', (p.extras || []).map((e) => esc(e.desc)).join(', '))}
    <div class="spr"><span>เบี้ยเลี้ยง<small>${p.days} วัน × ${fmt(set().allowance)} · ของใครของมัน</small></span><b class="num">${fmt(p.allowance)}</b><span class="spfix">แต่ละคน ${fmt(r.per)}</span></div>
    <div class="spsum">${r.parts.map((x) => `<div class="sps"><b>${esc(x.name)}</b><span class="num">${fmt(x.amount)}</span><small class="${x.hasBank ? '' : 'warn'}">${x.hasBank ? `${Object.keys(x.lines).map((k) => k === 'allowance' ? 'เบี้ยเลี้ยง' : LUMP_LABEL[k]).join(' · ')}` : 'ไม่มีบัญชี → จ่ายเงินสด'}</small></div>`).join('')}</div>
    ${save ? `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri" style="flex:1" data-act="splitSave">${ms('save')}บันทึกผู้รับเงิน</button><button class="btn" data-act="splitClose">ยกเลิก</button></div>${d.batch ? `<p class="formula" style="margin:6px 0 0">อยู่ในใบเสนอ ${esc(d.batch)} · ระบบแก้รายการในใบเสนอให้ ต้องพิมพ์ใบเสนอใหม่</p>` : ''}` : ''}</div>`;
}
/** การ์ดโอนรายคน (ใบที่แบ่งผู้รับเงินแล้ว) */
function partsCard(d) {
  if (!Array.isArray(d.parts) || !d.parts.length) return '';
  if (ST.splitOpen === d.no && splitEditable(d)) return splitBox(d, true);
  const nm = (k) => esc(((d.travelers || []).find((t) => t.id === (d.split || {})[k]) || {}).name || d.staffName);
  return `<div class="card"><h3>${ms('group')}โอนรายคน<span class="r">${d.parts.filter((p) => p.paid).length}/${d.parts.length} คนจ่ายแล้ว</span></h3><div class="lines">
    ${d.parts.map((p) => `<div><span>${esc(p.name)}<br><span class="f">${Object.keys(p.lines || {}).filter((k) => k !== 'adj').map((k) => k === 'allowance' ? 'เบี้ยเลี้ยง' : LUMP_LABEL[k]).join(' · ')} · ${p.paid ? `${p.paid.src === 'PC' ? 'จ่ายเงินสด' : 'โอนแล้ว'} ${dt(p.paid.date)}` : p.via === 'PC' ? 'รอจ่ายเงินสด' : 'รอโอน'}</span></span><b class="num">${fmt(p.amount)}</b></div>`).join('')}</div>
    <p class="formula" style="margin:6px 0 0">ค่าน้ำมัน: ${nm('fuel')} · ค่าที่พัก: ${nm('hotel')} · ค่าใช้จ่ายอื่น: ${nm('extra')}</p>
    ${isAdmin() && splitEditable(d) ? `<button class="btn block" style="margin-top:8px" data-act="splitOpen" data-v="${d.no}">${ms('swap_horiz')}เปลี่ยนผู้รับเงิน</button>` : ''}</div>`;
}
// ----- ใบสำคัญรับเงิน (ผู้รับเงินเซ็น) · 1 ใบ = ผู้รับ 1 คน ในใบเสนอ 1 ใบ (หรือใบ ADV/RMB ที่จ่ายเงินสดโดยตรง) -----
const REC_TAG = { fuel: ['fu', 'ค่าน้ำมัน'], hotel: ['h', 'ค่าที่พัก'], extra: ['ex', 'ค่าใช้จ่ายอื่น'], allowance: ['al', 'เบี้ยเลี้ยง'], adj: ['ex', 'ปรับยอด'], ext: ['e', 'ต่อทริป'], topup: ['x', 'ส่วนต่างหลังเคลียร์'], adv: ['a', 'เงินทดรอง'], rmb: ['r', 'เบิกคืน'], trv: ['al', 'ค่าเดินทาง'] };
function recRows(it, d) {
  const s = set(), title = d ? d.title : it.title, trip = d && (d.type || 'TRV') === 'TRV' ? `เดินทาง ${dRange(d.go, d.back)}` : '';
  const row = (k, sub, amt) => ({ k, title, sub: [sub, trip].filter(Boolean).join(' · '), ref: it.ref || '', amount: amt });
  if (it.kind === 'ext') return [row('ext', `ครั้งที่ ${d && d.ext ? d.ext.length : ''}`.trim(), it.amount)];
  if (it.kind === 'topup') return [row('topup', '', it.amount)];
  if (it.kind === 'rmb' || (d && d.type === 'RMB')) return [row('rmb', '', it.amount)];
  if (d && d.type === 'ADV') return [row('adv', '', it.amount)];
  const p = (d && d.plan) || {}, det = { fuel: `${fmt(p.km)} กม.`, hotel: `${p.paidNights != null ? p.paidNights : p.nights} คืน · ${roomsLine(roomRatesOf(p))}`, extra: (p.extras || []).map((e) => e.desc).join(', '), allowance: `${p.days} วัน × ${fmt(s.allowance)} (ของตนเอง)`, adj: '' };
  if (it.part && it.lines) return Object.keys(it.lines).map((k) => row(k, det[k], it.lines[k]));
  if (d && (d.type || 'TRV') === 'TRV' && d.plan) { // ใบคนเดียว / ใบแบบเดิม — แยกก้อนจากแผน (รวมเท่ายอดที่จ่ายจริง)
    const L = [['fuel', p.fuel], ['hotel', p.hotel], ['extra', (p.extras || []).reduce((t, e) => t + (Number(e.amount) || 0), 0)], ['allowance', p.allowance]].filter((x) => x[1] > 0);
    const sum = L.reduce((t, x) => t + x[1], 0); if (Math.abs(sum - it.amount) > 0.5) return [row('trv', '', it.amount)];
    return L.map(([k, v]) => row(k, k === 'allowance' ? `${p.people} คน × ${p.days} วัน × ${fmt(s.allowance)}` : det[k], v));
  }
  return [row('trv', '', it.amount)];
}
const recEligible = (b) => b && ['ceoOk', 'coo', 'paid'].includes(b.status);
/** list: [{key, payee, cash, bankTxt, rows, apv, ceoAt}] */
async function recPrint(list) {
  list = list.filter((x) => x.rows.length); if (!list.length) { toast('ไม่มีรายการที่พิมพ์ใบสำคัญรับเงินได้', 'error'); return; }
  const nos = (await api('recNo', { keys: list.map((x) => x.key) })).nos || {};
  const half = (x, copy) => { const tot = x.rows.reduce((t, r) => t + r.amount, 0);
    return `<div class="rhalf"><div class="ph"><img src="img/logo.png" alt="C2TECH"><div class="co"><b>บริษัท ซีทูเทค จำกัด</b><br>99/3 หมู่ 9 ต.วังไก่เถื่อน อ.หันคา จ.ชัยนาท 17130</div><div class="docno"><b>ใบสำคัญรับเงิน</b>เลขที่ ${esc(nos[x.key] || '')}<span class="rtag ${copy ? 'c' : ''}">${copy ? 'สำเนา · ผู้รับเงินเก็บ' : 'ต้นฉบับ · บริษัทเก็บ'}</span></div></div>
      <p class="rlead">ข้าพเจ้า <b>${esc(x.payee)}</b> ได้รับเงินจาก <b>บริษัท ซีทูเทค จำกัด</b> ตามรายการดังนี้</p>
      <table class="rtb"><thead><tr><th style="width:22px">ที่</th><th style="width:96px">ประเภท</th><th>รายละเอียด</th><th style="width:96px">อ้างอิง</th><th class="r" style="width:76px">จำนวนเงิน</th></tr></thead><tbody>
      ${x.rows.map((r, i) => { const first = i === 0 || x.rows[i - 1].ref !== r.ref || x.rows[i - 1].title !== r.title; // ชื่องานแสดงแถวแรกของแต่ละใบ แถวถัดไปเหลือแค่รายละเอียดก้อน
        return `<tr><td>${i + 1}</td><td><span class="rty ${REC_TAG[r.k][0]}">${REC_TAG[r.k][1]}</span></td><td>${first ? `<div class="rcl">${esc(r.title)}</div>` : ''}${r.sub ? `<small>${esc(first ? r.sub : String(r.sub).replace(/ · เดินทาง .*$/, ''))}</small>` : ''}</td><td class="num">${esc(r.ref)}</td><td class="r num">${fmt2(r.amount)}</td></tr>`; }).join('')}
      <tr class="rtot"><td></td><td colspan="3">รวมเป็นเงินทั้งสิ้น</td><td class="r num">${fmt2(tot)}</td></tr></tbody></table>
      <div class="rwords">(${bahtText(tot)})</div>
      <div class="rkv2"><span>รับเงินทาง</span><span>${esc(x.cash ? 'รับเงินสด (เงินสำรองจ่าย)' : x.bankTxt || 'โอนเข้าบัญชี')}</span><span>อ้างอิง</span><span>${x.apv ? `${esc(x.apv)}${x.ceoAt ? ` · CEO อนุมัติ ${thDate(String(x.ceoAt).slice(0, 10))}` : ''}` : 'จ่ายเงินสำรองจ่ายโดยตรง (ไม่ต้องเสนอ CEO)'}</span></div>
      <div class="rsigns"><div class="sign"><b>ผู้จ่ายเงิน</b><div class="ln">( ${esc(ST.me.name || '')} )</div><small>วันที่ ......../......../........</small></div><div class="sign"><b>ผู้รับเงิน</b><div class="ln">( ${esc(x.payee)} )</div><small>วันที่ ......../......../........</small></div></div></div>`; };
  // ครึ่งหน้า A4 ใส่ได้ ~6 รายการ · เกินนั้นแยกต้นฉบับ/สำเนาเป็นเต็มหน้า
  const pages = list.map((x) => x.rows.length <= 6 ? `<div class="a4 rec">${half(x, false)}<div class="rcut"><span>✂ ตัดตามรอยประ</span></div>${half(x, true)}</div>` : `<div class="a4 rec full">${half(x, false)}</div><div class="a4 rec full">${half(x, true)}</div>`).join('');
  showPrint('ใบสำคัญรับเงิน', `${list.length} คน · A4`, pages);
}
/** ใบสำคัญรับเงินจากใบเสนอ (ทุกคน หรือคนเดียว) */
function recFromBatch(b, onlyKey) {
  return bGroupList(b).filter((g) => g.key !== 'pcr' && !g.external && (!onlyKey || g.key === onlyKey)).map((g) => ({
    key: `${b.no}|${g.key}`, payee: g.payee, cash: g.cash, bankTxt: g.bank ? `โอน ${g.bank.bank} ${g.bank.no}` : '', apv: b.no, ceoAt: b.ceoApp ? b.ceoApp.at : b.ceoAt,
    rows: g.items.filter((it) => it.kind !== 'pcr').flatMap((it) => recRows(it, doc(it.ref))) }));
}
/** ใบสำคัญรับเงินจากหน้ารายละเอียดใบ: ทุกคนของใบนี้ ในทุกใบเสนอที่ CEO อนุมัติแล้ว */
async function recFromDoc(no) {
  const d = doc(no); if (!d) return;
  if (['ADV', 'RMB'].includes(d.type) && d.paidFrom === 'PC' && d.payment && !d.payment.batch) {
    return recPrint([{ key: d.no, payee: d.staffName, cash: true, apv: '', rows: recRows({ kind: d.type === 'RMB' ? 'rmb' : 'advance', ref: d.no, amount: d.requested }, d) }]);
  }
  const bnos = [...new Set([d.batch, d.payment && d.payment.batch, ...(d.parts || []).map((p) => p.paid && p.paid.batch), ...(d.ext || []).map((e) => e.paid && e.paid.batch), d.extPay && d.extPay.batch].filter(Boolean))];
  const list = [];
  for (const n of bnos) { let b; try { b = (await api('apvGet', { no: n })).batch; } catch (e) { continue; } if (!recEligible(b)) continue;
    const keys = new Set(b.items.filter((it) => it.ref === no).map((it) => groupKey(it))); recFromBatch(b).forEach((x) => { if (keys.has(x.key.split('|')[1])) list.push(x); }); }
  if (!list.length) { toast('ใบนี้ยังไม่ผ่าน CEO · พิมพ์ใบสำคัญรับเงินได้หลัง CEO อนุมัติ', 'error'); return; }
  return recPrint(list);
}
const recDocBtn = (d) => isAdmin() && d.type !== 'EXP' && !d.cancelled && ((d.batch && ['ceoOk', 'coo'].includes(d.batchStage)) || (d.payment && (d.payment.batch || (['ADV', 'RMB'].includes(d.type) && d.paidFrom === 'PC'))) || (d.parts || []).some((p) => p.paid) || (d.ext || []).some((e) => e.paid && e.paid.batch))
  ? `<button class="btn block" data-act="recDoc" data-v="${d.no}">${ms('receipt')}พิมพ์ใบสำคัญรับเงิน</button>` : '';
function actionsFor(d, lead) {
  const pc = ST.trv.pcBalance, pp = (ST.trv.people || []).find((x) => x.id === d.staffId) || {};
  if (isAdmin()) {
    if (d.status === 'submitted') return `${(d.type || 'TRV') === 'TRV' && (d.travelers || []).length > 1 ? splitBox(d, false) : ''}<div class="srcpick"><label><input type="radio" name="src" value="PC" ${pc >= d.requested || !pp.hasBank ? 'checked' : ''}> เงินสำรองจ่าย<br><small style="color:var(--sub)">เหลือ ${fmt(pc)} · เสนอ CEO แล้วจ่ายเงินสด</small></label><label><input type="radio" name="src" value="BANK" ${pc >= d.requested || !pp.hasBank ? '' : 'checked'} ${pp.hasBank ? '' : 'disabled'}> โอนเข้าบัญชี<br><small style="color:var(--sub)">${pp.hasBank ? (pp.bankPending ? 'บัญชีเพิ่งเปลี่ยน' : 'มีบัญชีรับโอน') : 'ยังไม่มีบัญชี'}</small></label></div>
      <div class="dstick"><button class="btn pri block" data-act="decide" data-v="approve">${ms('check')}อนุมัติ</button>
      <div style="display:flex;gap:8px"><button class="btn" style="flex:1" data-act="editReq">${ms('edit')}แก้ไข</button><button class="btn" style="flex:1" data-act="decideAsk" data-v="return">${ms('undo')}ส่งกลับแก้</button><button class="btn" style="flex:1" data-act="decideAsk" data-v="reject">${ms('block')}ไม่อนุมัติ</button></div>
      <div id="noteBox"></div></div>`;
    if (d.status === 'approve' && (d.type || 'TRV') === 'TRV') return `${preClearBtn(d)}<button class="btn ${preClearBtn(d).includes('openPreClr') ? '' : 'pri'} block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน</button>${tripTools(d)}`;
    if (d.status === 'approve') return `${preClearBtn(d)}<button class="btn ${preClearBtn(d).includes('openPreClr') ? '' : 'pri'} block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน</button>${tripTools(d)}${d.batch ? '' : `<button class="btn block" data-act="decideAsk" data-v="cancel">${ms('block')}ยกเลิกใบนี้</button><div id="noteBox"></div>`}`;
    if (d.status === 'open' && d.extReq) return `<div class="srcpick"><label><input type="radio" name="xsrc" value="PC" ${pc >= d.extReq.amount || !pp.hasBank ? 'checked' : ''}> จ่ายเงินสำรองจ่าย<br><small style="color:var(--sub)">เหลือ ${fmt(pc)} · เสนอ CEO แล้วจ่ายเงินสด</small></label><label><input type="radio" name="xsrc" value="BANK" ${pc >= d.extReq.amount || !pp.hasBank ? '' : 'checked'} ${pp.hasBank ? '' : 'disabled'}> โอนผ่านใบเสนอ CEO<br><small style="color:var(--sub)">${pp.hasBank ? 'เข้ารายการขออนุมัติโอน' : 'ยังไม่มีบัญชี'}</small></label></div>
      <button class="btn pri block" data-act="extOk">${ms('check')}อนุมัติต่อทริป (+${fmt(d.extReq.amount)})</button>${xadjBtn(d)}<button class="btn block" data-act="extNoAsk">${ms('block')}ไม่อนุมัติ</button><div id="noteBox"></div><div id="tripBox"></div>`;
    if (d.status === 'open' && d.extPay) return (d.extPay.batch ? `<button class="btn block" data-act="go" data-v="payq">${ms('approval')}เงินต่อทริปอยู่ในใบเสนอ ${esc(d.extPay.batch)}</button>` : `<button class="btn pri block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน (ต่อทริป ${fmt(d.extPay.amount)})</button><button class="btn block" data-act="extCancel">${ms('undo')}ยกเลิกการต่อทริป (กลับเป็นแผนเดิม)</button>`) + xadjBtn(d) + (tripTools(d) || '<div id="tripBox"></div>');
    if (d.status === 'open') return `<button class="btn block" data-act="openExt" data-v="${d.no}">${ms('add_location_alt')}ต่อทริป / เพิ่มสถานที่</button><button class="btn block" data-act="openClr" data-v="${d.no}">${ms('fact_check')}เคลียร์แทนทีมงาน</button>${tripTools(d)}`;
    if (d.status === 'clearSub') return `<button class="btn pri block" data-act="openClr" data-v="${d.no}">${ms('fact_check')}ตรวจผลเคลียร์</button>`;
    if (d.status === 'refund') return `<p class="formula" style="margin:0">รอ ${esc(d.staffName)} คืนเงิน <b>${fmt(-d.diff)}</b> บาท</p><div class="srcpick"><label><input type="radio" name="rhow" value="PC" checked> รับเงินสด (เข้าเงินสำรองจ่าย)</label><label><input type="radio" name="rhow" value="BANK"> โอนคืนเข้าบัญชี</label></div>
      <div class="field" id="rslipBox" hidden><label for="r-slip">สลิปที่ทีมงานโอนคืน</label><input class="inp" type="file" id="r-slip" accept="image/*,application/pdf" style="padding-top:6px"></div><button class="btn pri block" data-act="refundOk">${ms('task_alt')}รับเงินคืนแล้ว${poLeft(d).length ? '' : ' · ปิดใบ'}</button>`;
    if (d.status === 'topup' && d.payouts) return `<button class="btn pri block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน (ส่วนต่าง ${poLeft(d).length} คน · ${fmt(topupLeft(d))})</button>`;
    if (d.status === 'topup') return `<button class="btn pri block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน (ส่วนต่าง ${fmt(d.diff)})</button>${tripTools(d)}`;
    return '';
  }
  if (!lead) return isCeo() ? '' : `<p class="formula" style="margin:0">${ms('visibility', 'style="font-size:16px;vertical-align:-3px"')} คุณร่วมเดินทางในทริปนี้ · ผู้รับเงินคือ ${esc(d.staffName)}</p>`;
  if (d.status === 'returned' || d.status === 'submitted') return `<button class="btn pri block" data-act="editReq">${ms('edit')}${d.status === 'returned' ? 'แก้ไขและส่งใหม่' : 'แก้ไขคำขอ'}</button><button class="btn block" data-act="decideAsk" data-v="cancel">${ms('block')}ยกเลิกคำขอ</button><div id="noteBox"></div>`;
  if (d.status === 'open' && d.extReq) return `<p class="formula" style="margin:0">ส่งคำขอต่อทริปแล้ว (+${fmt(d.extReq.amount)} บาท) · รอ admin อนุมัติ</p>`;
  if (d.status === 'open' && d.extPay) return `<p class="formula" style="margin:0">อนุมัติต่อทริปแล้ว · รอ${d.extPay.via === 'PC' ? 'CEO อนุมัติแล้วรับเงินสด' : 'โอนเงิน'}เพิ่ม ${fmt(d.extPay.amount)} บาท · หลังได้รับเงินจึงส่งเคลียร์ได้</p>`;
  if (d.status === 'open') return `<button class="btn pri block" data-act="openClr" data-v="${d.no}">${ms('fact_check')}ส่งเคลียร์ (หลังจบทริป)</button><button class="btn block" data-act="openExt" data-v="${d.no}">${ms('add_location_alt')}ต่อทริป / เพิ่มสถานที่</button>`;
  const t = { approve: d.preClear ? `admin เคลียร์ยอดใช้จริงให้แล้ว · จะโอน ${fmt(d.requested)} บาท แล้วปิดใบให้อัตโนมัติ` : `อนุมัติแล้ว รอโอนเงินเข้าบัญชี${d.batchStage ? ` · ${BSTAGE_PILL[d.batchStage] || ''}` : ''}`, clearSub: 'ส่งเคลียร์แล้ว รอ admin ตรวจ', refund: `นำเงินคืน ${fmt(-d.diff)} บาทให้ admin แล้ว admin จะปิดใบให้`, topup: `จะได้รับเงินเพิ่ม ${fmt(d.diff)} บาท`, closed: 'ทริปนี้ปิดแล้ว', rejected: 'คำขอนี้ไม่ได้รับอนุมัติ' }[d.status];
  return t ? `<p class="formula" style="margin:0">${t}</p>` : '';
}

// ---------- เคลียร์ ----------
const fuelRow = (date) => ({ date, qty: '', amount: '', file: null, noRcpt: false, why: '' });
const addRow = () => ({ cat: (ST.settings.cats || []).find((c) => /อุปกรณ์|อะไหล่/.test(c)) || (ST.settings.cats || ['อื่นๆ'])[0], desc: '', amount: '', file: null, noRcpt: false, why: '', ok: false });
function newClr(d) {
  // admin: ส่วนเกินที่พักติ๊กอนุมัติไว้ให้ (ไม่อนุมัติค่อยเอาออก) · ซื้อเพิ่มระหว่างทางต้องติ๊กทีละรายการ
  const hotelEx = isAdmin();
  if (d.clearSub) { const s = d.clearSub; return JSON.parse(JSON.stringify({ fuel: s.fuel, fuels: s.fuels || null, people: s.people, days: s.days, stays: s.stays || [], ex: s.ex || [], add: (s.add || []).map((a) => ({ ...a, ok: false })), files: s.files || [], note: s.note || '', hotelEx, exOver: false, src: 'BANK' })); }
  return { fuel: '', fuels: d.plan.car === 'none' ? [] : [fuelRow(d.go)], people: d.plan.people, days: d.plan.days, stays: d.plan.nights ? [{ from: d.go, to: addDays(d.back, -1), rate: '', why: '', file: null }] : [], ex: (d.plan.extras || []).map(() => ({ amount: '', file: null, noRcpt: false, why: '' })), add: [], files: [], note: '', hotelEx, exOver: false, src: 'BANK' };
}
/** ข้อมูลเคลียร์ที่ส่งให้ backend */
const clrPayload = (k) => ({ ...(k.fuels ? { fuels: k.fuels } : { fuel: Number(k.fuel) }), people: Number(k.people), days: Number(k.days), stays: k.stays, ex: k.ex, add: (k.add || []).map(({ ok, ...a }) => a), files: k.files, note: k.note });
const addOkOf = (k) => (k.add || []).map((a, i) => (a.ok ? i : -1)).filter((i) => i >= 0);
/** ผลเคลียร์: สรุปรายการน้ำมัน + บรรทัดซื้อเพิ่มระหว่างทาง */
/** ช่องแนบไฟล์: ยังไม่แนบ = ช่องเลือกไฟล์ · แนบแล้ว = ปุ่มเล็ก "เปลี่ยนไฟล์" */
const fileIn = (has, id, data, label) => has ? `<label class="btn sm ghost fchg" for="${id}">${ms('swap_horiz')}เปลี่ยนไฟล์<input type="file" id="${id}" ${data} accept="image/*,application/pdf" class="vh" aria-label="${label}"></label>` : `<input class="inp" type="file" id="${id}" ${data} accept="image/*,application/pdf" style="padding-top:6px" aria-label="${label}">`;
const fuelNote = (a, p) => a && a.fuels && a.fuels.length ? `${a.fuels.length} รายการ${p && p.car !== 'ev' ? ` · ${fmt(a.fuels.reduce((t, f) => t + (Number(f.qty) || 0), 0))} ลิตร` : ''}` : '';
const addLines = (a) => (a.adds || []).map((e) => `<div><span>${esc(e.desc)} <span class="pill ${e.ok ? 'p-paid' : 'p-mute'}">ซื้อเพิ่ม${e.ok ? '' : ' · ไม่อนุมัติ'}</span>${e.why ? `<br><span class="f">ไม่มีใบเสร็จ: ${esc(e.why)}</span>` : ''}</span><b class="${e.ok ? '' : 'zero'}">${e.ok ? fmt(e.amount) : `<s>${fmt(e.amount)}</s>`}</b></div>`).join('');
/** รอบ 10: ค่าน้ำมัน/ค่าชาร์จเป็นรายการ — วันที่ · ลิตร (kWh) · บาท · สลิปของแต่ละรายการ */
/** รอบ 11: เลือกว่าใครสำรองจ่ายรายการนี้ (แสดงเฉพาะทริปที่มีหลายคน) */
function whoSel(d, kind, i, cur) {
  const T = (d && d.travelers) || []; if (T.length < 2) return '';
  const v = cur && T.some((t) => t.id === cur) ? cur : d.staffId;
  return `<label class="payer" for="by-${kind}-${i}">${ms('person', 'style="font-size:17px"')}<span>คนจ่าย</span><select class="sel" id="by-${kind}-${i}" data-by="${kind}:${i}">${T.map((t) => `<option value="${esc(t.id)}" ${t.id === v ? 'selected' : ''}>${esc(t.name)}${t.id === d.staffId ? ' (ผู้รับเงิน)' : ''}</option>`).join('')}</select></label>`;
}
// ===== รอบ 19: หน้าเคลียร์แบบหมวด — การ์ดมีเลข + ยอดย่อย · แต่ละรายการเป็นกล่อง ยุบได้ (แตะหัวรายการ) =====
function csec(n, icon, title, sub, key, total, body) {
  return `<section class="csec"><header class="csh"><span class="cnum">${n}</span><div class="cst"><b>${ms(icon)}${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>${total != null ? `<b class="csub num" id="cs-${key}" data-live>${fmt(total)}</b>` : ''}</header><div class="csb">${body}</div></section>`;
}
const rcOk = (x) => !!x.file || !!(x.noRcpt && String(x.why || '').trim());
const rcTag = (x, word) => x.file ? `<span class="ctag ok">${ms('check')}${word}แล้ว</span>` : rcOk(x) ? `<span class="ctag">ไม่มี${word}</span>` : `<span class="ctag warn">ยังไม่แนบ${word}</span>`;
const payTag = (d, by) => { const T = (d && d.travelers) || []; if (T.length < 2) return ''; const t = T.find((x) => x.id === by) || T.find((x) => x.id === d.staffId); return t ? `<span class="ctag">จ่าย: ${esc(String(t.name).split(' ')[0])}</span>` : ''; };
/** กล่องรายการ: เปิด = ช่องกรอก · ยุบ = บรรทัดสรุป + ป้ายสถานะ (ข้อมูลเดิมยังอยู่ครบ ตรวจจากข้อมูล ไม่ใช่จากช่องกรอก) */
function crow(key, i, summary, tags, body) {
  const closed = !!(ST.clrUi && ST.clrUi.closed.has(key));
  return `<div class="crow ${closed ? '' : 'open'}"><button type="button" class="crh" data-act="crow" data-v="${key}" aria-expanded="${!closed}"><span class="cri">${i + 1}</span><span class="crs">${closed ? summary : 'กำลังแก้ไข · แตะเพื่อยุบ'}</span><span class="crt">${tags}</span>${ms(closed ? 'expand_more' : 'expand_less', 'class="crx"')}</button>${closed ? '' : `<div class="crb">${body}</div>`}</div>`;
}
/** รายการที่กรอกครบแล้ว (ยุบไว้ตอนเปิดหน้า) */
function clrDone(d, k, r) {
  const out = [], loose = d.plan.car === 'ev' || d.plan.car === 'none';
  (k.fuels || []).forEach((f, i) => { if (f.date && Number(f.amount) > 0 && (loose || Number(f.qty) > 0) && rcOk(f)) out.push(`fu:${i}`); });
  k.stays.forEach((s, i) => { if (s.from && s.to && s.rate !== '' && s.rate != null && (!r.stayOver[i] || (String(s.why || '').trim() && s.file))) out.push(`st:${i}`); });
  (k.ex || []).forEach((x, i) => { if (x.amount !== '' && x.amount != null && rcOk(x)) out.push(`xc:${i}`); });
  (k.add || []).forEach((a, i) => { if (String(a.desc || '').trim() && Number(a.amount) > 0 && rcOk(a)) out.push(`ad:${i}`); });
  return out;
}
/** ลบรายการ → เลื่อนเลขของรายการที่ยุบไว้ให้ตรง */
function clrUiDel(kind, i) {
  const u = ST.clrUi; if (!u) return;
  u.closed = new Set([...u.closed].flatMap((key) => { const [k0, n] = key.split(':'), x = +n; return k0 !== kind ? [key] : x === i ? [] : [x > i ? `${k0}:${x - 1}` : key]; }));
}
function fuelsHtml(d, k, r) {
  const ev = d.plan.car === 'ev', none = d.plan.car === 'none', lo = addDays(d.go, -1), unit = ev ? 'kWh' : 'ลิตร';
  const row = (f, i) => crow(`fu:${i}`, i, `<b>${f.date ? dt(f.date) : '—'}</b>${Number(f.qty) > 0 ? ` · ${fmt(Number(f.qty))} ${unit}` : ''} · <b class="num">${fmt(Number(f.amount) || 0)}</b>`, `${payTag(d, f.by)}${rcTag(f, 'สลิป')}`, `<div class="furow"><div class="fug"><input class="inp" type="date" id="fu-d-${i}" data-fu="${i}:date" value="${esc(f.date)}" min="${lo}" max="${d.back}" aria-label="วันที่เติม รายการ ${i + 1}"><input class="inp num" type="number" step="0.01" id="fu-q-${i}" data-fu="${i}:qty" value="${esc(f.qty)}" placeholder="${unit}${ev || none ? ' (ถ้ามี)' : ''}" aria-label="${unit} รายการ ${i + 1}"><input class="inp num" type="number" id="fu-a-${i}" data-fu="${i}:amount" value="${esc(f.amount)}" placeholder="บาท" aria-label="ยอดเงิน รายการ ${i + 1}"><button class="xbtn" data-act="fuDel" data-v="${i}" aria-label="ลบรายการ ${i + 1}">${ms('close', 'style="font-size:18px"')}</button></div>
    ${whoSel(d, 'fu', i, f.by)}<div class="rc">${f.file ? `<span class="hint">${ms('check_circle', 'style="font-size:15px;vertical-align:-3px;color:var(--good)"')} สลิปแนบแล้ว ${fileBtn(f.file, 'ดู')}</span>` : `<label class="ckl"><input type="checkbox" id="fu-n-${i}" data-fun="${i}" ${f.noRcpt ? 'checked' : ''}> ไม่มีสลิป</label>${f.noRcpt ? `<input class="inp" id="fu-w-${i}" data-fu="${i}:why" value="${esc(f.why)}" placeholder="เหตุผลที่ไม่มีสลิป *">` : ''}`}${fileIn(f.file, `fu-f-${i}`, `data-fuf="${i}"`, `สลิป รายการ ${i + 1}`)}</div></div>`);
  return `<div class="items">${k.fuels.map(row).join('') || '<span class="hint">ไม่มีรายการ = ไม่ได้จ่ายค่า' + (ev ? 'ชาร์จ' : 'น้ำมัน') + '</span>'}
    <button class="btn sm cadd" data-act="fuAdd">${ms('add')}เพิ่มรายการ${ev ? 'ชาร์จ' : 'เติมน้ำมัน'}</button></div>`;
}
/** รอบ 10: ค่าใช้จ่ายที่ซื้อเพิ่มระหว่างทาง (ไม่ได้ขอไว้ตอนเบิก) · admin ติ๊กอนุมัติทีละรายการ */
function addsHtml(k, adminRev) {
  const A = k.add || [], C = ST.settings.cats || ['อื่นๆ'];
  const row = (a, i) => `${adminRev ? `<label class="ckl excheck caok"><input type="checkbox" id="ad-o-${i}" data-ado="${i}" ${a.ok ? 'checked' : ''}> อนุมัติรายการที่ ${i + 1} <b class="num">${fmt(Number(a.amount) || 0)}</b> บาท</label>` : ''}${crow(`ad:${i}`, i, `<b>${esc(a.desc || '—')}</b> · <b class="num">${fmt(Number(a.amount) || 0)}</b>`, `${payTag(doc(ST.clrNo), a.by)}${rcTag(a, 'ใบเสร็จ')}`, `<div class="exrow addrow">
    <div class="exl"><select class="sel" id="ad-c-${i}" data-ad="${i}:cat" aria-label="หมวด รายการ ${i + 1}">${C.map((c) => `<option ${c === a.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select><input class="inp" id="ad-d-${i}" data-ad="${i}:desc" value="${esc(a.desc)}" placeholder="รายละเอียด เช่น สายไฟติดตั้งหน้างาน"><input class="inp num" type="number" id="ad-a-${i}" data-ad="${i}:amount" value="${esc(a.amount)}" placeholder="บาท"><button class="xbtn" data-act="adDel" data-v="${i}" aria-label="ลบรายการ ${i + 1}">${ms('close', 'style="font-size:18px"')}</button></div>${whoSel(doc(ST.clrNo), 'ad', i, a.by)}
    <div class="rc">${a.file ? `<span class="hint">${ms('check_circle', 'style="font-size:15px;vertical-align:-3px;color:var(--good)"')} แนบแล้ว ${fileBtn(a.file, 'ดู')}</span>` : `<label class="ckl"><input type="checkbox" id="ad-n-${i}" data-adn="${i}" ${a.noRcpt ? 'checked' : ''}> ไม่มีใบเสร็จ</label>${a.noRcpt ? `<input class="inp" id="ad-w-${i}" data-ad="${i}:why" value="${esc(a.why)}" placeholder="เหตุผลที่ไม่มีใบเสร็จ *">` : ''}`}${fileIn(a.file, `ad-f-${i}`, `data-adf="${i}"`, `สลิป รายการซื้อเพิ่ม ${i + 1}`)}</div></div>`)}`;
  return `<div class="items">${A.map(row).join('') || '<span class="hint">ยังไม่มีรายการ</span>'}
    <button class="btn sm cadd" data-act="adAdd">${ms('add_shopping_cart')}เพิ่มค่าใช้จ่าย</button></div>`;
}
function preClrBox(d, r) {
  const orig = d.preClear ? d.preClear.requestedOrig : d.requested;
  return `<div class="diffbox even" style="margin:12px 0;display:block"><small style="display:block;color:var(--sub)">ยอดที่จะโอนให้ ${esc(d.staffName)}</small><b style="font-size:22px">${r.total !== orig ? `<s style="font-size:14px;color:var(--sub);font-weight:500">${fmt(orig)}</s> → ` : ''}${fmt(r.total)} บาท</b></div>
    ${d.batch ? `<div class="banner warn" style="margin-bottom:10px">${ms('print')}<span>อยู่ในใบเสนอ <b class="num">${esc(d.batch)}</b> ที่ยังรอ CEO เซ็น · ระบบแก้ยอดในใบเดิมให้ <b>ต้องพิมพ์ใบเสนอใหม่</b> ก่อนให้ CEO เซ็น</span></div>` : ''}`;
}
/** โหลดผลเคลียร์ก่อนโอนเดิมกลับเข้าฟอร์ม (กดแก้ผลเคลียร์ก่อนโอน) */
function clrFromPre(d) {
  const a = d.preClear.actual || {}, k = newClr(d);
  return { ...k, fuel: a.fuel, fuels: a.fuels ? a.fuels.map((f) => ({ ...f, noRcpt: !f.file, why: f.why || '' })) : null, people: a.people, days: a.days, stays: (a.stays || []).map((x) => ({ ...x })), files: [...(a.files || [])], note: d.preClear.note || '',
    add: (a.adds || []).map((x) => ({ ...x, noRcpt: !x.file, why: x.why || '', ok: !!x.ok })),
    ex: (a.extras || []).map((e) => ({ amount: e.actual, file: e.file || null, noRcpt: !e.file, why: e.why || '' })), hotelEx: !!a.hotelExApproved, exOver: !!a.exOverApproved };
}
function clrCalc(d, k) {
  const s = set(), p = d.plan, allowance = (Number(k.people) || 0) * (Number(k.days) || 0) * s.allowance, cap = nightCapOf(p);
  const m = new Map(); let err = '';
  k.stays.forEach((st) => { if (!st.from || !st.to || st.to < st.from) { err = 'วันที่ที่พักไม่ถูกต้อง'; return; } if (st.from < d.go || st.to > d.back) { err = 'วันที่ที่พักต้องอยู่ในช่วงทริป'; return; } if (st.rate === '' || st.rate == null) { err = 'ใส่ราคาที่พักให้ครบทุกช่วง'; return; } for (let i = 0; i <= dayDiff(st.from, st.to); i++) { const x = addDays(st.from, i); m.set(x, (m.get(x) || 0) + (Number(st.rate) || 0)); } });
  // รอบ 11: วันซ้ำได้ (พักหลายห้อง) · ช่วงที่ครอบคืนที่รวมแล้วเกินเพดาน ต้องมีเหตุผล+ใบเสร็จ
  const nightsOf = (st) => (st.from && st.to && st.to >= st.from ? Array.from({ length: dayDiff(st.from, st.to) + 1 }, (_, i) => addDays(st.from, i)) : []);
  // รอบ 15: คืนที่ขอไว้ว่าไม่เบิกค่าที่พัก เพดาน = 0
  const skipSet = new Set(p.hotelSkip || []), capAt = (x) => (skipSet.has(x) ? 0 : cap);
  const stayOver = k.stays.map((st) => nightsOf(st).some((x) => Number(st.rate) > capAt(x) || (m.get(x) || 0) > capAt(x)));
  const staySkip = k.stays.map((st) => nightsOf(st).some((x) => skipSet.has(x)));
  const nights = [...m.values()], hotelClaim = nights.reduce((t, a) => t + a, 0), hotelCap = [...m.entries()].reduce((t, [x, a]) => t + Math.min(a, capAt(x)), 0), hotelExcess = hotelClaim - hotelCap;
  // staff เห็นยอดคาดการณ์ (นับทุกอย่าง · ส่วนเกิน/ซื้อเพิ่ม รอ admin) · admin นับตามที่ติ๊ก
  const proj = !isAdmin();
  const hotel = proj || k.hotelEx ? hotelClaim : hotelCap;
  if (!err && k.stays.some((st, i) => stayOver[i] && (!String(st.why || '').trim() || !st.file))) err = k.stays.some((st, i) => stayOver[i] && staySkip[i] && (!String(st.why || '').trim() || !st.file)) ? 'มีคืนที่ขอไว้ว่าไม่เบิกค่าที่พัก · ถ้าจ่ายจริง ใส่เหตุผลและแนบใบเสร็จ (admin เป็นผู้อนุมัติ)' : `ที่พักเกินเกณฑ์ ${fmt(cap)} บาท/คืน · ใส่เหตุผลและแนบใบเสร็จที่พักของช่วงนั้น`;
  const ex = (p.extras || []).map((e, i) => { const r = k.ex[i] || {}, act = Number(r.amount) || 0; return { ...e, actual: act, counted: proj || k.exOver ? act : Math.min(act, e.amount), filled: r.amount !== '' && r.amount != null, ok: !!r.file || (r.noRcpt && String(r.why || '').trim()) }; });
  const extras = ex.reduce((t, e) => t + e.counted, 0), exOver = ex.reduce((t, e) => t + Math.max(0, e.actual - e.amount), 0);
  if (!err && ex.some((e) => !e.filled)) err = 'ใส่ยอดจริงของค่าใช้จ่ายอื่นให้ครบ';
  if (!err && ex.some((e) => !e.ok)) err = 'ค่าใช้จ่ายอื่นทุกรายการต้องแนบใบเสร็จ หรือติ๊กไม่มีใบเสร็จพร้อมเหตุผล';
  let fuel;
  if (k.fuels) {
    fuel = k.fuels.reduce((t, f) => t + (Number(f.amount) || 0), 0); const lo = addDays(d.go, -1), ev = p.car === 'ev';
    if (k.fuels.some((f) => !f.date || f.date < lo || f.date > d.back)) err = err || 'วันที่เติมน้ำมัน/ชาร์จต้องอยู่ในช่วงทริป';
    else if (k.fuels.some((f) => !(Number(f.amount) > 0))) err = err || `ใส่ยอดเงิน${ev ? 'ค่าชาร์จ' : 'ค่าน้ำมัน'}ทุกรายการ`;
    else if (!ev && p.car !== 'none' && k.fuels.some((f) => !(Number(f.qty) > 0))) err = err || 'ใส่จำนวนลิตรทุกรายการเติมน้ำมัน';
    else if (k.fuels.some((f) => !f.file && !(f.noRcpt && String(f.why || '').trim()))) err = err || `${ev ? 'ค่าชาร์จ' : 'ค่าน้ำมัน'}ทุกรายการต้องแนบสลิป หรือติ๊กไม่มีสลิปพร้อมเหตุผล`;
  } else { fuel = Number(k.fuel) || 0; if (k.fuel === '' || k.fuel == null) err = err || 'ใส่ค่าน้ำมัน/ค่าชาร์จจริง (ไม่มีใส่ 0)'; }
  const adds = k.add || [];
  if (adds.some((a) => !String(a.desc || '').trim() || !(Number(a.amount) > 0))) err = err || 'ค่าใช้จ่ายที่ซื้อเพิ่ม · ใส่รายละเอียดและยอดเงินทุกรายการ';
  else if (adds.some((a) => !a.file && !(a.noRcpt && String(a.why || '').trim()))) err = err || 'ค่าใช้จ่ายที่ซื้อเพิ่มทุกรายการต้องแนบสลิป หรือติ๊กไม่มีใบเสร็จพร้อมเหตุผล';
  const addClaim = adds.reduce((t, a) => t + (Number(a.amount) || 0), 0), addTotal = proj ? addClaim : adds.reduce((t, a) => t + (a.ok ? Number(a.amount) || 0 : 0), 0);
  const pending = proj ? hotelExcess + exOver + addClaim : 0;
  const total = fuel + allowance + hotel + extras + addTotal;
  // รอบ 11: ใครสำรองจ่าย (ทริปหลายคน) — แบ่งเหมือน backend · เบี้ยเลี้ยง/ไม่ระบุ = ผู้รับเงิน
  const ids = new Set((d.travelers || []).map((t) => t.id)), who = (x) => (x && ids.has(x) ? x : d.staffId), paid = {};
  const put = (x, a) => { const w = who(x); paid[w] = (paid[w] || 0) + (Number(a) || 0); };
  if (k.fuels) k.fuels.forEach((f) => put(f.by, f.amount)); else put('', fuel);
  k.stays.forEach((st) => { const rate = Number(st.rate) || 0; put(st.by, nightsOf(st).reduce((t, x) => { const tot = m.get(x) || rate; return t + (proj || k.hotelEx || tot <= cap ? rate : rate * cap / tot); }, 0)); });
  ex.forEach((e, i) => put((k.ex[i] || {}).by, e.counted)); adds.forEach((a) => { if (proj || a.ok) put(a.by, a.amount); }); put('', allowance);
  const others = Object.keys(paid).filter((id) => id !== d.staffId && paid[id] > 0).map((id) => ({ staffId: id, name: ((d.travelers || []).find((t) => t.id === id) || {}).name || '', amount: Math.round(paid[id] * 100) / 100 }));
  const othersAmt = others.reduce((t, o) => t + o.amount, 0);
  return { allowance, fuel, nights: nights.length, hotelClaim, hotelExcess, hotel, cap, ex, extras, exOver, addClaim, addTotal, pending, proj, total, err, stayOver, others, othersAmt };
}
function vClr() {
  const pre = !!ST.clrPre && isAdmin(); const d = doc(ST.clrNo); if (!d || !(d.status === 'open' || (isAdmin() && d.status === 'clearSub') || (pre && d.status === 'approve')) || (!isAdmin() && d.staffId !== ST.me.id)) { ST.view = isAdmin() ? 'clear' : 'home'; return isAdmin() ? vClearList() : vMyTrips(); }
  const k = ST.clr || (ST.clr = newClr(d)); const r = clrCalc(d, k), diff = r.total - r.othersAmt - d.requested, s = set();
  const adminRev = isAdmin();
  if (!ST.clrUi || ST.clrUi.no !== d.no) ST.clrUi = { no: d.no, closed: new Set(clrDone(d, k, r)) };
  const stNights = (st) => (st.from && st.to && st.to >= st.from ? dayDiff(st.from, st.to) + 1 : 0);
  const staySub = `อนุมัติไว้ ${roomsLine(roomRatesOf(d.plan))}${(d.plan.hotelSkip || []).length ? ` · <span style="color:var(--warn)">ไม่เบิกคืน ${d.plan.hotelSkip.map((x) => dt(x)).join(', ')}</span>` : ''}`;
  const stays = `<div class="items">${k.stays.map((st, i) => crow(`st:${i}`, i, `<b>${st.from ? dt(st.from) : '—'}${st.to && st.to !== st.from ? '–' + dt(st.to) : ''}</b> · ${stNights(st)} คืน × <b class="num">${fmt(Number(st.rate) || 0)}</b>`, `${payTag(d, st.by)}${r.stayOver[i] ? `<span class="ctag warn">เกินเกณฑ์</span>${rcTag(st, 'ใบเสร็จ')}` : ''}`, `<div class="stay"><div class="sd"><input class="inp" type="date" id="st-f-${i}" data-st="${i}:from" value="${st.from}" min="${d.go}" max="${d.back}" aria-label="ตั้งแต่"><span>ถึง</span><input class="inp" type="date" id="st-t-${i}" data-st="${i}:to" value="${st.to}" min="${d.go}" max="${d.back}" aria-label="ถึง"></div><div class="sr"><input class="inp num" type="number" id="st-r-${i}" data-st="${i}:rate" value="${esc(st.rate)}" placeholder="บาท/คืน" aria-label="ราคาต่อคืน"><button class="xbtn" data-act="stayDel" data-v="${i}" aria-label="ลบช่วง">${ms('close', 'style="font-size:18px"')}</button></div>${whoSel(d, 'st', i, st.by)}<div class="stover" id="st-ov-${i}" ${r.stayOver[i] ? '' : 'hidden'}><div class="banner warn">${ms('hotel')}<span>ค่าที่พักต่อคืน (รวมทุกห้องในคืนเดียวกัน) เกินเกณฑ์ ${fmt(r.cap)} บาท · <b>ใส่เหตุผลและแนบใบเสร็จ</b> admin เป็นผู้ตัดสินส่วนเกิน</span></div><input class="inp" id="st-w-${i}" data-st="${i}:why" value="${esc(st.why || '')}" placeholder="เหตุผลที่เกิน * เช่น โรงแรมใกล้หน้างานเต็ม"><div class="rc">${st.file ? `<span class="hint">${ms('check_circle', 'style="font-size:15px;vertical-align:-3px;color:var(--good)"')} ใบเสร็จที่พัก ${fileBtn(st.file, 'ดู')}</span>` : ''}${fileIn(st.file, `st-file-${i}`, `data-stf="${i}"`, `ใบเสร็จที่พัก ช่วงที่ ${i + 1}`)}</div></div></div>`)).join('') || '<span class="hint">ไม่มีรายการ = ไม่ได้จ่ายค่าที่พัก</span>'}
      <button class="btn sm cadd" data-act="stayAdd">${ms('add')}เพิ่มห้อง / ช่วงที่พัก</button></div>
      ${r.hotelExcess > 0 ? (adminRev ? `<label class="ckl excheck"><input type="checkbox" id="c-hex" data-cchk="hotelEx" ${k.hotelEx ? 'checked' : ''}> อนุมัติส่วนเกินที่พัก <b>${fmt(r.hotelExcess)}</b> บาท (เอาติ๊กออก = จ่ายไม่เกิน ${fmt(r.cap)}/คืน)</label>` : `<div class="banner info" style="margin-top:8px">${ms('hotel')}<span>นับยอดที่พักเต็มตามจริงแล้ว · ส่วนเกิน <b>${fmt(r.hotelExcess)}</b> บาท รอ admin อนุมัติ</span></div>`) : ''}`;
  const ex = r.ex.length ? `<div class="items">${r.ex.map((e, i) => { const x = k.ex[i];
      return crow(`xc:${i}`, i, `<b>${esc(e.desc)}</b> · ขอไว้ ${fmt(e.amount)} · จริง <b class="num">${x.amount === '' || x.amount == null ? '—' : fmt(Number(x.amount) || 0)}</b>`, `${payTag(d, x.by)}${rcTag(x, 'ใบเสร็จ')}${e.actual > e.amount ? '<span class="ctag warn">เกินที่ขอ</span>' : ''}`, `<div class="exrow clr"><div class="exh"><b>${esc(e.desc)}</b><span>${esc(e.cat)} · ขอไว้ ${fmt(e.amount)}</span></div><div class="exl"><input class="inp num" type="number" id="xc-a-${i}" data-xc="${i}:amount" value="${esc(x.amount)}" placeholder="ยอดจริง (บาท)"><input class="inp" type="file" id="xc-f-${i}" data-xcf="${i}" accept="image/*,application/pdf" style="padding-top:6px" aria-label="ใบเสร็จ ${esc(e.desc)}"></div>${whoSel(d, 'xc', i, x.by)}
        ${x.file ? `<span class="hint">${ms('check_circle', 'style="font-size:15px;vertical-align:-3px;color:var(--good)"')} แนบแล้ว ${fileBtn(x.file, 'ดู')}</span>` : `<label class="ckl"><input type="checkbox" id="xc-n-${i}" data-xcn="${i}" ${x.noRcpt ? 'checked' : ''}> ไม่มีใบเสร็จ</label>${x.noRcpt ? `<input class="inp" id="xc-w-${i}" data-xc="${i}:why" value="${esc(x.why)}" placeholder="เหตุผลที่ไม่มีใบเสร็จ * (admin ยืนยัน)">` : ''}`}
        ${e.actual > e.amount ? `<span class="overtag bad">ใช้เกินที่ขอ ${fmt(e.actual - e.amount)} บาท</span>` : ''}</div>`); }).join('')}</div>
      ${r.exOver > 0 && adminRev ? `<label class="ckl excheck"><input type="checkbox" id="c-exo" data-cchk="exOver" ${k.exOver ? 'checked' : ''}> อนุมัติค่าใช้จ่ายอื่นที่เกินที่ขอ <b>${fmt(r.exOver)}</b> บาท</label>` : ''}` : '';
  const files = `<div class="field full" style="margin:0"><label for="c-files">ไฟล์แนบอื่น (ถ้ามี)</label><input class="inp" type="file" id="c-files" accept="image/*,application/pdf" multiple style="padding-top:6px"><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${k.files.map((f, i) => `<span class="chip">${fileBtn(f, `ใบเสร็จ ${i + 1}`)}<button class="btn sm ghost" style="height:20px;padding:0 2px" data-act="fileDel" data-v="${i}" aria-label="เอาไฟล์ออก">${ms('close', 'style="font-size:16px"')}</button></span>`).join('') || '<span class="hint">ยังไม่แนบ</span>'}</div></div>`;
  // หมวดเรียงตามลำดับ · เลขหมวดนับเฉพาะหมวดที่แสดง
  const car = d.plan.car, fuelTitle = car === 'ev' ? 'ค่าชาร์จรถไฟฟ้า' : car === 'none' ? 'ค่าน้ำมัน/ค่าชาร์จที่จ่ายจริง' : 'ค่าน้ำมัน';
  const fuelBody = k.fuels ? fuelsHtml(d, k, r) : `<div class="field" style="margin:0"><label for="c-fuel">${car === 'ev' ? 'ค่าชาร์จรถไฟฟ้าตามจริง (บาท)' : car === 'none' ? 'ค่าน้ำมัน/ค่าชาร์จที่จ่ายจริง (บาท) · ไม่ได้จ่ายใส่ 0' : 'ค่าน้ำมันตามจริง (บาท)'}</label><input class="inp num" type="number" id="c-fuel" data-c="fuel" value="${esc(k.fuel)}" placeholder="รวมทุกใบเสร็จน้ำมัน"></div>`;
  const secs = [
    ['groups', 'คนและวัน', `ใช้คิดเบี้ยเลี้ยง · ${esc(k.people)} คน × ${esc(k.days)} วัน × ${fmt(s.allowance)}`, 'al', r.allowance, `<div class="fgrid" style="margin:0"><div class="field" style="margin:0"><label for="c-people">จำนวนคน</label><input class="inp num" type="number" id="c-people" data-c="people" value="${esc(k.people)}"></div><div class="field" style="margin:0"><label for="c-days">จำนวนวันจริง</label><input class="inp num" type="number" id="c-days" data-c="days" value="${esc(k.days)}"></div></div>`],
    [car === 'ev' ? 'ev_station' : 'local_gas_station', fuelTitle, k.fuels ? `${k.fuels.length} รายการ · แนบสลิปทุกรายการ` : 'ยอดรวมตามใบเสร็จ', 'fu', r.fuel, fuelBody],
    (d.plan.nights || k.stays.length) ? ['hotel', 'ที่พัก', staySub, 'st', r.hotel, stays] : null,
    r.ex.length ? ['request_quote', 'ค่าใช้จ่ายที่ขอไว้', 'ใส่ยอดจริงและแนบใบเสร็จทุกรายการ', 'xc', r.extras, ex] : null,
    ['add_shopping_cart', 'ซื้อเพิ่มระหว่างทาง', adminRev ? 'ไม่ได้ขอไว้ · ติ๊กอนุมัติทีละรายการ ไม่ติ๊ก = ไม่จ่าย' : 'ไม่ได้ขอไว้ · รอ admin อนุมัติ', 'ad', r.addTotal, addsHtml(k, adminRev)],
    ['attach_file', adminRev ? 'ไฟล์แนบอื่น' : 'ไฟล์แนบอื่นและหมายเหตุ', 'ถ้ามี', 'fi', null, files + (!adminRev ? `<div class="field" style="margin:10px 0 0"><label for="c-note">หมายเหตุถึง admin (ถ้ามี)</label><input class="inp" id="c-note" data-c="note" value="${esc(k.note)}"></div>` : '')],
  ].filter(Boolean).map((x, i) => csec(i + 1, x[0], x[1], x[2], x[3], x[4], x[5])).join('');
  const topSrc = adminRev && !pre && (diff > 0 || r.others.length) && !r.err ? `<div class="srcpick" style="margin-bottom:8px"><label><input type="radio" name="tsrc" value="PC" ${k.src === 'PC' ? 'checked' : ''}> จ่ายส่วนต่างเงินสำรองจ่าย<br><small style="color:var(--sub)">เหลือ ${fmt(ST.trv.pcBalance)}</small></label><label><input type="radio" name="tsrc" value="BANK" ${k.src === 'BANK' ? 'checked' : ''}> โอนส่วนต่าง</label></div><p class="formula" style="margin:-2px 0 8px">${topupCeoNote(Math.max(0, diff) + r.othersAmt)}</p>` : '';
  return `<div style="display:flex;gap:8px;align-items:center;margin-bottom:12px;flex-wrap:wrap"><button class="btn sm ghost" data-act="go" data-v="${isAdmin() ? 'clear' : 'home'}">${ms('arrow_back')}${isAdmin() ? 'เคลียร์เงิน' : 'ทริปของฉัน'}</button><span class="tpill t-TRV">TRV</span><b class="num">${d.no}</b><span style="color:var(--sub)">${esc(d.staffName)} · ${esc(d.title)} · ${dRange(d.go, d.back)}</span></div>
    ${pre ? `<div class="banner info" style="margin-bottom:12px">${ms('receipt_long')}<span><b>เคลียร์ก่อนโอน</b> · ทริปจบแล้วแต่ยังไม่ได้โอน ใส่ยอดที่ ${esc(d.staffName)} สำรองจ่ายจริง · ระบบจะโอนตามยอดจริงและปิดใบทันทีเมื่อโอนเสร็จ</span></div>` : ''}
    ${adminRev && d.status === 'clearSub' ? `<div class="banner info" style="margin-bottom:12px">${ms('inbox')}<span><b>${esc(d.clearSub.byName)}</b> ส่งเคลียร์เมื่อ ${dtTime(d.clearSub.at)} · ตรวจตัวเลขกับใบเสร็จ แก้ได้ แล้วกดยืนยัน${d.clearSub.note ? `<br>หมายเหตุ: ${esc(d.clearSub.note)}` : ''}</span></div>` : ''}
    ${!adminRev && d.clearReturn ? `<div class="banner warn" style="margin-bottom:12px">${ms('edit_note')}<span>admin ส่งกลับให้แก้: <b>${esc(d.clearReturn)}</b></span></div>` : ''}
    <div class="grid g2 cgrid"><div class="csecs">${secs}</div>
    <div class="card calc" id="clrCalcCard"><div id="calcBody"><h3>${ms('summarize')}สรุปยอดเคลียร์</h3><div class="lines">
      <div><span>ยอดเบิก</span><b>${fmt(d.requested)}</b></div><div><span>${d.plan.car === 'ev' ? 'ค่าชาร์จ' : 'น้ำมัน'}จริง${k.fuels ? `<br><span class="f">${k.fuels.length} รายการ${d.plan.car !== 'ev' && k.fuels.length ? ` · ${fmt(k.fuels.reduce((t, f) => t + (Number(f.qty) || 0), 0))} ลิตร` : ''}</span>` : ''}</span><b>${!k.fuels && k.fuel === '' ? '—' : fmt(r.fuel)}</b></div>
      <div><span>เบี้ยเลี้ยง<br><span class="f">${esc(k.people)} คน × ${esc(k.days)} วัน × ${fmt(s.allowance)}</span></span><b>${fmt(r.allowance)}</b></div>
      <div><span>ที่พัก ${r.nights} คืน${r.hotelExcess > 0 ? `<br><span class="f">${r.proj ? `รอ admin ตัดสินส่วนเกิน ${fmt(r.hotelExcess)}` : k.hotelEx ? `รวมส่วนเกิน ${fmt(r.hotelExcess)} ที่อนุมัติ` : `คืนไม่เกิน ${fmt(r.cap)}/คืน`}</span>` : ''}</span><b>${fmt(r.hotel)}</b></div>
      ${r.ex.length ? `<div><span>ค่าใช้จ่ายอื่นที่ขอไว้</span><b>${fmt(r.extras)}</b></div>` : ''}
      ${(k.add || []).length ? `<div><span>ซื้อเพิ่มระหว่างทาง<br><span class="f">${r.proj ? 'รอ admin อนุมัติ' : `อนุมัติ ${k.add.filter((a) => a.ok).length}/${k.add.length} รายการ`}</span></span><b>${fmt(r.addTotal)}</b></div>` : ''}
      <div class="tot"><span>ใช้จริง</span><b>${r.err ? '—' : fmt(r.total)}</b></div>
      ${r.others.length && !r.err ? r.others.map((o) => `<div><span>${esc(o.name)} สำรองจ่าย<br><span class="f">โอนคืนให้ ${esc(o.name)} โดยตรง</span></span><b>${fmt(o.amount)}</b></div>`).join('') + `<div><span>${esc(d.staffName)} ใช้เอง<br><span class="f">เทียบกับที่รับไป ${fmt(d.requested)}</span></span><b>${fmt(r.total - r.othersAmt)}</b></div>` : ''}</div>
      ${r.pending > 0 && !r.err ? `<p class="formula" style="margin:8px 0 0">${ms('pending', 'style="font-size:15px;vertical-align:-3px"')} รวมยอดที่รอ admin อนุมัติ ${fmt(r.pending)} บาท · ถ้าไม่อนุมัติ ยอดจะลดลง</p>` : ''}
      ${r.err ? `<p class="formula" style="margin:12px 0;color:var(--warn)">${esc(r.err)}</p>` : pre ? preClrBox(d, r) : `<div class="diffbox ${diff < 0 ? 'refund' : diff > 0 ? 'topup' : 'even'}" style="margin:12px 0"><span>${r.others.length ? esc(d.staffName) + ' · ' : ''}${diff < 0 ? (r.others.length ? 'ต้องคืนเงิน' : 'ทีมงานต้องคืนเงิน') : diff > 0 ? 'บริษัทต้องจ่ายเพิ่ม' : r.others.length ? 'พอดี' : 'พอดี ปิดใบได้ทันที'}</span><b>${fmt(Math.abs(diff))} บาท</b></div>${r.others.length ? `<div class="diffbox topup" style="margin:-4px 0 12px"><span>บริษัทโอนให้คนที่สำรองจ่าย<br><small>${r.others.map((o) => `${esc(o.name)} ${fmt(o.amount)}`).join(' · ')}</small></span><b>${fmt(r.othersAmt)} บาท</b></div>` : ''}`}
      ${topSrc}</div>
      ${pre ? `<button class="btn pri block" data-act="clrPre">${ms('task_alt')}ยืนยันผลเคลียร์${r.err ? '' : ` · โอน ${fmt(r.total)}`}</button>` : adminRev ? `<button class="btn pri block" data-act="clrConfirm">${ms('task_alt')}ยืนยันผลเคลียร์</button>${d.status === 'clearSub' ? `<div class="field" style="margin-top:10px"><label for="c-ret">เหตุผล (ถ้าส่งกลับให้แก้)</label><input class="inp" id="c-ret" placeholder="เช่น ใบเสร็จน้ำมันไม่ชัด"></div><button class="btn block" style="margin-top:6px" data-act="clrReturn">${ms('undo')}ส่งกลับให้แก้</button>` : ''}`
        : `<button class="btn pri block" data-act="clrSubmit">${ms('send')}ส่งเคลียร์ให้ admin ตรวจ</button>`}
    </div></div>
    <button type="button" class="cstrip" id="clrStrip" data-live data-act="clrSum">${r.err ? `${ms('error')}<span>ยังไม่ครบ · ${esc(r.err)}</span>` : `<span>ใช้จริง <b class="num">${fmt(r.total)}</b></span><span>${diff < 0 ? 'คืน' : diff > 0 ? 'จ่ายเพิ่ม' : 'พอดี'} <b class="num">${fmt(Math.abs(diff))}</b></span>`}${ms('expand_less')}</button>`;
}

// ---------- ขออนุมัติโอน (ใบเสนอ CEO · APV) ----------
const STAGE = { ceo: 'รอ CEO เซ็น', ceoOk: 'CEO อนุมัติ · รอส่งเรื่องเข้าระบบ', coo: 'รอ COO โอน', paid: 'โอนครบแล้ว', cancelled: 'ยกเลิก' };
// COO โอนแยกรายคน — กลุ่มผู้รับเงิน (ต้องตรงกับ groupKey ฝั่ง backend)
const groupKey = (it) => it.kind === 'pcr' ? 'pcr' : (it.via === 'PC' ? 'c' : '') + (it.staffId ? `u:${it.staffId}` : `x:${it.payee || it.id}`);
const isCashKey = (k) => /^c[ux]:/.test(k);
function bGroupList(b) { const m = new Map(); (b.items || []).forEach((it) => { const k = groupKey(it); if (!m.has(k)) m.set(k, []); m.get(k).push(it); });
  return [...m.entries()].map(([key, items]) => ({ key, items, payee: items[0].payee, bank: items[0].bank, external: items[0].external, cash: isCashKey(key), amount: Math.round(items.reduce((t, i) => t + i.amount, 0) * 100) / 100, paid: (b.paidGroups || {})[key] || null })); }
const stageText = (b) => { if (b.status === 'ceoOk' && (b.items || []).length && b.items.every((i) => i.via === 'PC')) return 'CEO อนุมัติ · รอ admin จ่าย'; if (b.status !== 'coo') return STAGE[b.status]; const g = bGroupList(b), n = g.filter((x) => x.paid).length; return n ? `รอ COO โอน · ${n}/${g.length} คน` : 'รอ COO โอน'; };
const preNote = (x) => x.preClear ? ` <span class="pill p-pre">เคลียร์แล้ว · ขอไว้ ${fmt(x.preClear.orig)}</span>` : '';
const STAGE_I = { ceo: 0, ceoOk: 1, coo: 2, paid: 4 };
const KIND = { advance: 'เงินเบิก', topup: 'จ่ายส่วนต่างหลังเคลียร์', rmb: 'เบิกคืน', exp: 'ค่าใช้จ่ายบริษัท', pcr: 'เบิกชดเชยเงินสำรองจ่าย', ext: 'เงินต่อทริป' };
const kindLabel = (x) => x.kind === 'advance' ? (x.type === 'ADV' ? 'เงินทดรอง' : 'เงินเบิกค่าเดินทาง') : KIND[x.kind] || '';
const stepper = (st) => { const i = STAGE_I[st] ?? 0; return `<div class="steps">${['เสนอ CEO เซ็น', 'ส่งเรื่องเข้าระบบ', 'COO โอน', 'โอนครบ'].map((t, k) => `<div class="step ${k < i ? 'done' : k === i ? 'cur' : ''}"><i>${k < i ? '✓' : k + 1}</i>${t}</div>`).join('')}</div>`; };
const bankLine = (x) => x.via === 'PC' ? '<span class="pill p-cash">เงินสำรองจ่าย</span> admin จ่ายเงินสด' : x.external ? 'ตามใบแจ้งหนี้' : x.bank ? `${esc(x.bank.bank)} <span class="num">${esc(x.bank.no)}</span>` : '<span style="color:var(--bad)">ยังไม่มีบัญชี</span>';
function bahtText(n) {
  const N = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  const grp = (s) => { let o = ''; const L = s.length; for (let i = 0; i < L; i++) { const d = +s[i], p = L - i - 1; if (!d) continue; if (p === 1 && d === 1) o += 'สิบ'; else if (p === 1 && d === 2) o += 'ยี่สิบ'; else if (p === 0 && d === 1 && L > 1) o += 'เอ็ด'; else o += N[d] + P[p]; } return o; };
  const txt = (s) => { s = s.replace(/^0+/, ''); if (!s) return ''; if (s.length > 6) return txt(s.slice(0, -6)) + 'ล้าน' + grp(s.slice(-6).replace(/^0+/, '')); return grp(s); };
  const v = Math.round(Math.abs(Number(n) || 0) * 100), b = String(Math.floor(v / 100)), st = v % 100;
  return `${b === '0' ? 'ศูนย์' : txt(b)}บาท${st ? txt(String(st)) + 'สตางค์' : 'ถ้วน'}`;
}
async function loadApv() { try { ST.apv = await api('apvQueue'); } catch (e) { fail(e); ST.apv = { wait: [], batches: [] }; } render(); }
function vPayq() {
  if (!ST.apv) { loadApv(); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const W = ST.apv.wait, un = ST.unsel || (ST.unsel = new Set()), bc = ST.bconf || (ST.bconf = new Set());
  const sel = W.filter((x) => !un.has(x.id)), sum = sel.reduce((t, x) => t + x.amount, 0);
  if (ST.apvTab === 'closed') return apvTabs() + vApvClosed();
  const active = ST.apv.batches.filter((b) => !['paid', 'cancelled'].includes(b.status)), done = ST.apv.batches.filter((b) => b.status === 'paid').slice(0, 6), canc = [];
  const bcard = (b) => `<div class="card bcard" role="button" tabindex="0" data-act="openBatch" data-v="${b.no}"><div class="row"><b class="num">${b.no}</b><span class="pill ${b.status === 'paid' ? 'p-closed' : b.status === 'cancelled' ? 'p-mute' : 'p-pending'}">${stageText(b)}</span><span class="sp num" style="font-weight:700;font-size:16px">${fmt(b.total)}</span></div>${b.status === 'cancelled' ? '' : stepper(b.status)}<small style="color:var(--sub)">${b.items.length} รายการ · สร้าง ${dt(b.date)}${b.paidAt ? ` · โอน ${dt(b.paidAt)}` : ''}</small>${b.status === 'cancelled' ? '' : `<button class="btn sm pbtn" data-act="apvPrint" data-v="${b.no}">${ms('print')}พิมพ์ใบเสนอ CEO (A4)</button>`}</div>`;
  const row = (x) => `<tr><td>${isAdmin() ? `<input type="checkbox" class="chk" data-sel="${esc(x.id)}" ${un.has(x.id) ? '' : 'checked'} aria-label="เลือก ${esc(x.title)}">` : ''}</td>
    <td>${x.ceoNote ? `<span class="pill p-refund" style="display:inline-block;margin-bottom:4px">${ms('edit_note', 'style="font-size:15px;vertical-align:-3px"')} ${esc(x.ceoNote)}</span><br>` : ''}${x.type !== 'PC' ? tpill(x.type) : ''}<span class="kind">${kindLabel(x)}</span>${x.noCeo ? ' <span class="pill p-paid">ไม่ต้องเสนอ CEO</span>' : ''} ${x.ref ? `<button class="btn sm ghost" style="height:auto;padding:0 4px" data-act="openDoc" data-v="${esc(x.ref)}"><span class="num">${esc(x.ref)}</span></button>` : ''}<span class="sub" style="display:block;color:var(--sub);font-size:12.5px">${esc(x.title)}</span></td>
    <td>${esc(x.payee)}<span style="display:block;color:var(--sub);font-size:12.5px">${bankLine(x)}</span>${x.bankPending ? `<label class="ckl" style="color:var(--bad);font-size:12.5px;margin-top:4px"><input type="checkbox" data-bconf="${esc(x.id)}" ${bc.has(x.id) ? 'checked' : ''}> บัญชีเพิ่งเปลี่ยน · ตรวจกับเจ้าตัวแล้ว</label>` : ''}</td><td class="r num">${fmt(x.amount)}</td></tr>`;
  return `${apvTabs()}<p style="margin:0 0 14px;color:var(--sub)">รวมรายการที่ต้องจ่ายเป็นใบเดียว → พิมพ์เสนอ <b style="color:var(--ink)">CEO</b> เซ็น → รายการโอน: <b style="color:var(--ink)">ส่งเรื่องเข้าระบบ</b> → <b style="color:var(--ink)">COO</b> โอน แนบสลิป · รายการ<b style="color:var(--ink)">เงินสำรองจ่าย</b>: admin จ่ายเงินสดหลัง CEO อนุมัติ</p>
  <div class="grid g2" style="align-items:start"><div class="card"><h3>${ms('pending_actions')}รายการรอเข้าใบเสนอ CEO<span class="r">${W.length} รายการ</span></h3>
    ${W.length ? `<div class="tablewrap"><table class="pqt"><thead><tr><th style="width:36px">${isAdmin() ? `<input type="checkbox" class="chk" id="selAll" aria-label="เลือกทั้งหมด" ${sel.length === W.length ? 'checked' : ''}>` : ''}</th><th>รายการ</th><th>ผู้รับเงิน</th><th class="r">ยอด</th></tr></thead><tbody>${W.map(row).join('')}</tbody>
      <tfoot><tr><td></td><td colspan="2">เลือก ${sel.length} รายการ</td><td class="r num">${fmt(sum)}</td></tr></tfoot></table></div>
      ${isAdmin() ? `<button class="btn pri block" style="margin-top:12px" data-act="apvCreate" ${sel.length ? '' : 'disabled'}>${ms('note_add')}สร้างใบเสนอ CEO ${sel.length} รายการ · ${fmt(sum)} บาท</button>` : ''}`
    : '<div class="empty">ไม่มีรายการรอ · รายการที่เลือก "โอนจากบัญชี" จะมาอยู่ที่นี่</div>'}</div>
    <div class="stack"><h3 style="font-size:15px;margin:0">ใบเสนอที่กำลังดำเนินการ</h3>${active.map(bcard).join('') || '<div class="card empty">ยังไม่มี</div>'}
      ${done.length ? `<h3 style="font-size:15px;margin:6px 0 0">ปิดล่าสุด</h3>${done.map(bcard).join('')}<button class="btn block" data-act="apvTab" data-v="closed">${ms('inventory_2')}ดูใบเสนอที่ปิดแล้วทั้งหมด · ค้นหา · พิมพ์รายงาน</button>` : ''}${canc.length ? `<details><summary style="cursor:pointer;color:var(--sub)">ใบที่ยกเลิก (${canc.length})</summary><div class="stack" style="margin-top:8px">${canc.map(bcard).join('')}</div></details>` : ''}</div></div>`;
}
/** รอบ 10: แท็บใบเสนอ — กำลังดำเนินการ / ปิดแล้ว (ค้นหา + พิมพ์รายงานเก็บเป็นหลักฐาน) */
function apvTabs() {
  const n = (ST.apv.batches || []).filter((b) => ['paid', 'cancelled'].includes(b.status)).length;
  return `<div class="apvtabs" role="tablist">${[['active', 'กำลังดำเนินการ'], ['closed', `ปิดแล้ว (${n})`]].map(([k, l]) => `<button class="${(ST.apvTab || 'active') === k ? 'on' : ''}" role="tab" aria-selected="${(ST.apvTab || 'active') === k}" data-act="apvTab" data-v="${k}">${l}</button>`).join('')}</div>`;
}
const bCloseDate = (b) => String(b.paidAt || (b.status === 'cancelled' ? (b.timeline.slice(-1)[0] || {}).at || b.date : b.date)).slice(0, 10);
const thMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return `${['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][m - 1]} ${y + 543}`; };
function apvClosedList() {
  const q = String(ST.apvQ || '').trim().toLowerCase(), ym = ST.apvMonth || 'all';
  return (ST.apv.batches || []).filter((b) => ['paid', 'cancelled'].includes(b.status))
    .filter((b) => ym === 'all' || bCloseDate(b).slice(0, 7) === ym)
    .filter((b) => !q || [b.no, String(b.total), ...[...b.items, ...(b.removed || []), ...(b.dropped || [])].flatMap((x) => [x.ref, x.title, x.payee, String(x.amount)])].some((t) => String(t || '').toLowerCase().includes(q)));
}
function vApvClosed() {
  const all = (ST.apv.batches || []).filter((b) => ['paid', 'cancelled'].includes(b.status));
  const months = [...new Set(all.map((b) => bCloseDate(b).slice(0, 7)))].sort().reverse().slice(0, 6), ym = ST.apvMonth || 'all';
  const L = apvClosedList(), paid = L.filter((b) => b.status === 'paid');
  const card = (b) => { const g = bGroupList(b); return `<div class="card bcard" role="button" tabindex="0" data-act="openBatch" data-v="${b.no}"><div class="row"><b class="num">${b.no}</b><span class="pill ${b.status === 'paid' ? 'p-closed' : 'p-mute'}">${b.status === 'paid' ? 'จ่ายครบแล้ว' : 'ยกเลิก'}</span><span class="sp num" style="font-weight:700;font-size:16px">${fmt(b.total)}</span></div>
    <small style="color:var(--sub)">${b.items.length} รายการ · ${g.length} คน · ${b.status === 'paid' ? 'ปิด' : 'ยกเลิก'} ${dt(bCloseDate(b))}${g.some((x) => x.cash) ? ' · มีเงินสำรองจ่าย' : ''}${(b.removed || []).length ? ` · ถอด ${b.removed.length}` : ''}</small>
    <small style="color:var(--sub);display:block">${esc([...new Set(b.items.map((x) => x.payee))].slice(0, 4).join(', '))}</small>
    <button class="btn sm pbtn" data-act="apvReport" data-v="${b.no}">${ms('print')}พิมพ์รายงานปิดงาน</button></div>`; };
  return `<div class="card" style="margin-bottom:12px"><div class="field" style="margin:0"><label for="apv-q">ค้นหา</label><input class="inp" id="apv-q" value="${esc(ST.apvQ || '')}" placeholder="เลข APV / TRV / ชื่อ / ยอดเงิน" autocomplete="off"></div>
    <div class="chips" style="margin-top:10px">${[['all', 'ทั้งหมด'], ...months.map((m) => [m, thMonth(m)])].map(([k, l]) => `<button class="chip ${ym === k ? 'on' : ''}" data-act="apvMonth" data-v="${k}">${l}</button>`).join('')}</div>
    ${ym !== 'all' && paid.length ? `<button class="btn block" style="margin-top:10px" data-act="apvMonthReport" data-v="${ym}">${ms('print')}พิมพ์สรุปทั้งเดือน ${thMonth(ym)} · ${paid.length} ใบ · ${fmt(paid.reduce((t, b) => t + b.total, 0))} บาท</button>` : ''}</div>
    <div class="stack">${L.map(card).join('') || `<div class="card empty">${all.length ? 'ไม่พบใบเสนอที่ตรงกับคำค้น' : 'ยังไม่มีใบเสนอที่ปิดแล้ว'}</div>`}</div>`;
}
function showPrint(title, sub, pages) {
  let pv = $('#printv'); if (!pv) { pv = document.createElement('div'); pv.id = 'printv'; pv.className = 'printv'; document.body.appendChild(pv); }
  pv.innerHTML = `<div class="pbar"><b>${title}</b><small>${sub}</small><span style="margin-left:auto;display:flex;gap:8px"><button class="btn pri sm" data-act="doPrint">${ms('print')}พิมพ์ / บันทึก PDF</button><button class="btn sm" data-act="closePrint">${ms('close')}ปิด</button></span></div><div class="pages">${pages}</div>`;
  pv.classList.add('on'); fitPrint();
}
const tTime = (iso) => iso ? `${thDate(String(iso).slice(0, 10))} ${new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })} น.` : '—';
/** รอบ 11: ตราประทับในรายงานปิดงาน — CEO / COO ไม่ต้องเซ็นซ้ำ (ระบุวันที่อนุมัติ/โอนจากระบบ) · admin เซ็นช่องเดียว */
const dRange2 = (ds) => { const u = [...new Set(ds.filter(Boolean))].sort(); return !u.length ? '' : u.length === 1 ? thDate(u[0]) : `${thDate(u[0])} – ${thDate(u[u.length - 1])}`; };
function ceoStamp(b) {
  if (b.ceoSkip) return `<span class="rstamp g">✓ ไม่ต้องเสนอ CEO<br>${b.ceoSkip.limit > 0 ? `ส่วนต่างไม่เกิน ${fmt(b.ceoSkip.limit)} บาท` : 'ส่วนต่างหลังเคลียร์ (ตั้งค่า)'}<br>${thDate(String(b.ceoSkip.at).slice(0, 10))}</span>`;
  if (b.ceoApp) return `<span class="rstamp g">✓ CEO อนุมัติแล้ว<br>${esc(b.ceoApp.name)}<br>${tTime(b.ceoApp.at)}</span>`;
  if (b.ceoAt) return `<span class="rstamp g">✓ CEO อนุมัติแล้ว<br>เอกสารลงนามแนบในระบบ<br>${tTime(b.ceoAt)}</span>`;
  return '<span class="rstamp m">ยังไม่ผ่าน CEO</span>';
}
function payStamp(b, g) {
  const bank = g.filter((x) => !x.cash && x.paid), cash = g.filter((x) => x.cash && x.paid), sum = (L) => fmt(L.reduce((t, x) => t + x.amount, 0));
  const out = [];
  if (bank.length) out.push(`<span class="rstamp b">✓ COO โอนแล้ว<br>${dRange2(bank.map((x) => x.paid.date))}<br>${bank.length} คน · ${sum(bank)} บาท</span>`);
  if (cash.length) out.push(`<span class="rstamp p">✓ admin จ่ายเงินสด<br>${dRange2(cash.map((x) => x.paid.date))}<br>${cash.length} คน · ${sum(cash)} บาท</span>`);
  return out.join('') || '<span class="rstamp m">ยังไม่ได้จ่าย</span>';
}
/** รายงานปิดใบเสนอ (A4) — หลักฐานเก็บแฟ้ม: ใครอนุมัติเมื่อไร · จ่ายใคร ช่องทางไหน เมื่อไร · รายการที่ถอด · ประวัติ */
async function apvReport(no) {
  const r = await api('apvGet', { no }), b = r.batch, g = bGroupList(b);
  const cashAmt = g.filter((x) => x.cash).reduce((t, x) => t + x.amount, 0), paidAmt = g.filter((x) => x.paid).reduce((t, x) => t + x.amount, 0);
  const ceo = b.ceoApp ? `${esc(b.ceoApp.name)} · ${tTime(b.ceoApp.at)} (ผ่านแอป · รหัส ${esc(b.ceoApp.ref)})` : b.ceoAt ? `${tTime(b.ceoAt)} (เซ็นกระดาษ · แนบสแกนในระบบ)` : '—';
  const proof = (x) => !x.paid ? '<span style="color:#B83A30">ยังไม่จ่าย</span>' : `${thDate(x.paid.date)} · ${x.paid.cash ? `จ่ายเงินสดโดย ${esc(x.paid.byName || 'admin')}` : `สลิป${x.paid.whole ? 'รวม' : ''} ✓`}${(x.paid.edits || []).length ? ` · แก้ไข ${x.paid.edits.length} ครั้ง` : ''}`;
  const rows = g.map((x, i) => `<tr class="pg"><td>${i + 1}</td><td><b>${esc(x.payee)}</b><br><small>${x.cash ? 'เงินสำรองจ่าย' : x.external ? 'ตามใบแจ้งหนี้' : x.bank ? `${esc(x.bank.bank)} ${esc(x.bank.no)}` : ''}</small></td><td>${x.cash ? 'เงินสำรองจ่าย' : 'โอน'}</td><td style="text-align:right"><b>${fmt(x.amount)}</b></td><td>${proof(x)}</td></tr>`
    + x.items.map((it) => `<tr><td></td><td style="padding-left:14px"><span class="num">${esc(it.ref || '')}</span> · ${esc(it.title)}</td><td><small>${esc(kindLabel(it))}</small></td><td style="text-align:right">${fmt(it.amount)}</td><td></td></tr>`).join('')).join('')
    + [...(b.removed || []).map((x) => [x, x.removeNote || 'ถอดออก']), ...(b.dropped || []).map((x) => [x, `CEO ไม่อนุมัติ${x.ceoNote ? ': ' + x.ceoNote : ''}`])].map(([x, why]) => `<tr class="drop"><td>–</td><td><s>${esc(x.ref || '')} · ${esc(x.title)} · ${esc(x.payee)}</s><br><small>${esc(why)}</small></td><td></td><td style="text-align:right"><s>${fmt(x.amount)}</s></td><td></td></tr>`).join('');
  const edits = g.flatMap((x) => (x.paid && x.paid.edits || []).map((e) => `${esc(x.payee)}: ${esc(e.note)} (${esc(e.byName)} · ${tTime(e.at)})`));
  const page = `<div class="a4 rpt">${a4Head('บริษัท ซีทูเทค จำกัด', '99/3 หมู่ 9 ต.วังไก่เถื่อน อ.หันคา จ.ชัยนาท 17130', `<b>รายงานปิดใบเสนอขออนุมัติจ่าย</b>เลขที่ ${b.no}<br>${b.status === 'paid' ? 'จ่ายครบแล้ว' : b.status === 'cancelled' ? 'ยกเลิก' : stageText(b)}`)}
    <table class="kvt"><tr><td>สร้างโดย</td><td>${esc(b.createdByName)} · ${tTime(b.createdAt)}</td><td>CEO อนุมัติ</td><td>${ceo}</td></tr>
      <tr><td>ยอดรวม</td><td><b>${fmt(b.total)}</b> บาท<br><small>(${bahtText(b.total)})</small></td><td>${b.status === 'cancelled' ? 'ยกเลิกเมื่อ' : 'ปิดงาน'}</td><td>${b.status === 'cancelled' ? `${dt(bCloseDate(b))}${b.cancelNote ? ' · ' + esc(b.cancelNote) : ''}` : b.paidAt ? thDate(b.paidAt) : '—'}${b.bankRef ? `<br><small>อ้างอิงธนาคาร ${esc(b.bankRef)}</small>` : ''}</td></tr></table>
    <table style="width:100%;border-collapse:collapse;margin-top:10px"><thead><tr><th style="width:24px">ที่</th><th style="text-align:left">ผู้รับเงิน / ใบอ้างอิง</th><th style="text-align:left;width:86px">ช่องทาง / ประเภท</th><th style="text-align:right;width:76px">ยอด</th><th style="text-align:left;width:150px">จ่ายเมื่อ · หลักฐาน</th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td></td><td colspan="2"><b>รวมจ่ายจริง</b> · โอน ${fmt(paidAmt - g.filter((x) => x.cash && x.paid).reduce((t, x) => t + x.amount, 0))} · เงินสำรองจ่าย ${fmt(g.filter((x) => x.cash && x.paid).reduce((t, x) => t + x.amount, 0))}</td><td style="text-align:right"><b>${fmt(paidAmt)}</b></td><td>${paidAmt < b.total ? `<small style="color:#B83A30">ค้างจ่าย ${fmt(b.total - paidAmt)}</small>` : ''}</td></tr></tfoot></table>
    ${edits.length ? `<div class="rnote"><b>แก้ไขหลักฐานการจ่าย:</b> ${edits.join(' · ')}</div>` : ''}
    <div class="rnote"><b>ประวัติ:</b> ${b.timeline.map((t) => `${tTime(t.at)} ${esc(t.text)}${t.byName ? ` (${esc(t.byName)})` : ''}`).join(' · ')}</div>
    <div class="signs three rstamps"><div class="sign"><b>ผู้จัดทำ (admin)</b><div class="ln">( ${esc(b.createdByName)} )</div><small>วันที่ ......../......../........</small></div>
      <div class="sign"><b>ผู้อนุมัติ (CEO)</b>${ceoStamp(b)}</div><div class="sign"><b>ผู้โอน / ผู้จ่าย</b>${payStamp(b, g)}</div></div>
    <div class="pfoot"><span>พิมพ์จาก C2-Pay · ${tTime(new Date().toISOString())}${cashAmt ? ` · เงินสำรองจ่าย ${fmt(cashAmt)}` : ''}</span><span>${b.no}</span></div></div>`;
  showPrint(b.no, 'รายงานปิดงาน · A4', page);
}
/** สรุปใบเสนอที่ปิดทั้งเดือน (A4) */
function apvMonthReport(ym) {
  const L = (ST.apv.batches || []).filter((b) => b.status === 'paid' && bCloseDate(b).slice(0, 7) === ym).sort((a, b) => a.no.localeCompare(b.no));
  let cash = 0, bank = 0;
  const rows = L.map((b, i) => { const g = bGroupList(b); const c = g.filter((x) => x.cash).reduce((t, x) => t + x.amount, 0); cash += c; bank += b.total - c;
    return `<tr><td>${i + 1}</td><td class="num"><b>${b.no}</b></td><td>${thDate(bCloseDate(b))}</td><td>${esc([...new Set(b.items.map((x) => x.payee))].join(', '))}<br><small>${b.items.map((x) => esc(x.ref || x.title)).join(', ')}</small></td><td style="text-align:right">${fmt(b.total - c)}</td><td style="text-align:right">${c ? fmt(c) : '–'}</td><td style="text-align:right"><b>${fmt(b.total)}</b></td></tr>`; }).join('');
  const page = `<div class="a4 rpt">${a4Head('บริษัท ซีทูเทค จำกัด', '99/3 หมู่ 9 ต.วังไก่เถื่อน อ.หันคา จ.ชัยนาท 17130', `<b>สรุปใบเสนอที่ปิดแล้ว</b>ประจำเดือน ${thMonth(ym)}`)}
    <table style="width:100%;border-collapse:collapse"><thead><tr><th style="width:24px">ที่</th><th style="text-align:left">เลขที่</th><th style="text-align:left">ปิดงาน</th><th style="text-align:left">ผู้รับเงิน / ใบอ้างอิง</th><th style="text-align:right">โอน</th><th style="text-align:right">เงินสำรองจ่าย</th><th style="text-align:right">รวม</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td></td><td colspan="3"><b>รวม ${L.length} ใบ</b> (${bahtText(cash + bank)})</td><td style="text-align:right"><b>${fmt(bank)}</b></td><td style="text-align:right"><b>${fmt(cash)}</b></td><td style="text-align:right"><b>${fmt(cash + bank)}</b></td></tr></tfoot></table>
    <div class="signs"><div class="sign"><b>ผู้จัดทำ</b><div class="ln">( .............................. )</div></div><div class="sign"><b>ผู้ตรวจ</b><div class="ln">( .............................. )</div></div></div>
    <div class="pfoot"><span>พิมพ์จาก C2-Pay · ${tTime(new Date().toISOString())}</span><span>${thMonth(ym)}</span></div></div>`;
  showPrint(`สรุป ${thMonth(ym)}`, `${L.length} ใบเสนอ · A4`, page);
}
function drawBatch(no) {
  const b = ST.apv && ST.apv.batches.find((x) => x.no === no); if (!b) return;
  ST.openBatch = no; const ad = isAdmin();
  if (isCeo() && b.status === 'ceo') { drawCeo(b); return; }
  const list = b.items.map((x) => `<div style="display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-top:1px solid var(--line)">${b.status === 'ceo' && ad ? `<input type="checkbox" class="chk" data-keep="${esc(x.id)}" checked aria-label="CEO อนุมัติ ${esc(x.title)}">` : ''}<span style="flex:1;min-width:0"><span class="kind">${kindLabel(x)}</span> ${x.ref ? `<span class="num" style="font-size:12.5px">${esc(x.ref)}</span>` : ''}<br>${esc(x.title)}${preNote(x)}<br><small style="color:var(--sub)">${esc(x.payee)} · ${bankLine(x)}</small>${b.status === 'ceo' && ad ? `<div class="field" data-noteof="${esc(x.id)}" hidden style="margin-top:6px"><input class="inp" id="kn-${esc(x.id)}" placeholder="สิ่งที่ CEO ให้แก้ (ถ้ามี)"></div>` : ''}</span><b class="num">${fmt(x.amount)}</b></div>`).join('');
  const dropped = (b.dropped || []).length ? `<div class="card"><h3>${ms('undo')}CEO ไม่อนุมัติ (กลับไปรอ)</h3>${b.dropped.map((x) => `<div style="padding:6px 0;border-top:1px solid var(--line)"><span class="kind">${kindLabel(x)}</span> ${esc(x.ref || '')} · ${esc(x.title)} · <b class="num">${fmt(x.amount)}</b>${x.ceoNote ? `<br><small style="color:var(--warn)">ให้แก้: ${esc(x.ceoNote)}</small>` : ''}</div>`).join('')}</div>` : '';
  let act = '';
  const cancel = `<button class="btn ghost block" data-act="apvCancelAsk">${ms('block')}ยกเลิกใบเสนอ (รายการกลับไปรอ)</button><div id="noteBox"></div>`;
  if (ad && b.status === 'ceo') act = `<div class="field"><label for="b-scan">แนบรูปหรือสแกนใบที่ CEO เซ็นแล้ว</label><input class="inp" type="file" id="b-scan" accept="image/*,application/pdf" style="padding-top:6px"></div><p class="formula" style="margin:0">ติ๊กออกรายการที่ CEO ไม่อนุมัติ แล้วใส่สิ่งที่ให้แก้ (ถ้ามี) · รายการนั้นจะกลับไปรอเข้าใบเสนอใหม่</p><button class="btn pri block" data-act="apvCeo">${ms('verified')}CEO เซ็นอนุมัติแล้ว</button>${cancel}`;
  const bankLeft = bGroupList(b).some((g) => !g.cash && !g.paid);
  if (ad && b.status === 'ceoOk' && !bankLeft) act = `<p class="formula" style="margin:0">ทุกรายการในใบนี้เป็นเงินสำรองจ่าย · ไม่ต้องส่งเรื่องเข้าระบบธนาคาร · จ่ายเงินสดแล้วกดบันทึกที่การ์ดแต่ละคน</p>${bGroupList(b).some((g) => g.paid) ? '' : cancel}`;
  else if (ad && b.status === 'ceoOk') act = `<div class="field"><label for="b-ref">เลขอ้างอิงในระบบธนาคาร (ถ้ามี)</label><input class="inp" id="b-ref"></div><button class="btn pri block" data-act="apvSent">${ms('send')}ส่งเรื่องเข้าระบบแล้ว · รอ COO</button>${cancel}`;
  if (ad && b.status === 'coo') { const anyPaid = bGroupList(b).some((g) => g.paid);
    act = !bankLeft ? (anyPaid ? '' : cancel) : `<details class="wslip"><summary>${ms('receipt')}COO โอนรวมก้อนเดียว? แนบสลิปเดียว${anyPaid ? ' (คนที่ยังไม่โอน)' : 'ทั้งใบ'}</summary><div class="fgrid" style="margin-top:8px"><div class="field"><label for="b-date">วันที่โอน</label><input class="inp" type="date" id="b-date" value="${todayTH()}"></div><div class="field"><label for="b-slip">สลิปการโอน</label><input class="inp" type="file" id="b-slip" accept="image/*,application/pdf" style="padding-top:6px"></div></div><button class="btn block" data-act="apvPaid">${ms('task_alt')}บันทึกโอน${anyPaid ? 'ส่วนที่เหลือ' : 'ทั้งใบ'} · สลิปเดียว</button></details>${anyPaid ? '' : cancel}`; }
  openDrawer(`<div class="dh"><div><div style="display:flex;gap:8px;align-items:center"><span class="tpill t-PC">APV</span><span class="pill ${b.status === 'paid' ? 'p-closed' : b.status === 'cancelled' ? 'p-mute' : 'p-pending'}">${stageText(b)}</span></div><h2 class="num">${b.no}</h2></div><button class="btn sm ghost x" data-act="closeDrawer" aria-label="ปิด">${ms('close')}</button></div>
    <div class="db">${b.status === 'cancelled' ? (b.cancelNote ? `<div class="banner bad">${ms('block')}<span>ยกเลิก: ${esc(b.cancelNote)}</span></div>` : '') : stepper(b.status)}
      <div class="money3" style="grid-template-columns:1fr"><div class="hl"><small>ยอดรวม ${b.items.length} รายการ</small><b>${fmt(b.total)}</b><small>(${bahtText(b.total)})</small></div></div>
      ${b.status === 'cancelled' ? '' : `<button class="btn ${b.status === 'ceo' ? 'pri' : ''} block" data-act="apvPrint" data-v="${b.no}">${ms('print')}พิมพ์ใบเสนอ CEO (A4)</button>`}
      ${ad && recEligible(b) && bGroupList(b).some((g) => g.key !== 'pcr' && !g.external) ? `<button class="btn block" data-act="recAll" data-v="${b.no}">${ms('receipt')}พิมพ์ใบสำคัญรับเงินทุกคน (${bGroupList(b).filter((g) => g.key !== 'pcr' && !g.external).length} ใบ)</button>` : ''}
      ${reprintBanner(b, ad)}${personsHtml(b, ad)}${apvWho(b, ad)}<div class="card"><h3>${ms('list_alt')}รายการ</h3>${list}</div>${dropped}${removedHtml(b)}
      ${b.scan || b.slip ? `<div class="card"><h3>${ms('attach_file')}หลักฐาน</h3><div style="display:flex;gap:6px;flex-wrap:wrap">${fileBtn(b.scan, 'ใบที่ CEO เซ็น')}${fileBtn(b.slip, 'สลิปการโอน')}</div>${b.bankRef ? `<p class="formula" style="margin:8px 0 0">อ้างอิงธนาคาร: ${esc(b.bankRef)}</p>` : ''}</div>` : ''}
      <div class="card"><h3>${ms('history')}ความเคลื่อนไหว</h3><ul class="tl">${b.timeline.map((t) => `<li>${esc(t.text)}${t.amt != null ? ` · <b class="num">${fmt(t.amt)}</b>` : ''}<small>${dtTime(t.at)} · ${esc(t.byName)}</small></li>`).join('')}</ul></div>
    </div>${act ? `<div class="df">${act}</div>` : ''}`);
}
/** ใบเสนอที่ยอดเปลี่ยนหลังพิมพ์ (เคลียร์ก่อนโอน) → เตือนพิมพ์ใหม่ก่อนให้ CEO เซ็น */
function reprintBanner(b, ad) {
  if (b.status !== 'ceo' || !b.changedAt || (b.printedAt && b.printedAt >= b.changedAt)) return '';
  const ch = (b.changes || []).filter((c) => !b.printedAt || c.at > b.printedAt);
  return `<div class="banner warn">${ms('print')}<span><b>ยอดเปลี่ยน${b.printedAt ? 'หลังพิมพ์' : ''}</b> · ${ch.map((c) => `${esc(c.ref)} ${fmt(c.from)} → ${fmt(c.to)}`).join(' · ')} (เคลียร์ก่อนโอน)${ad ? ' · <b>พิมพ์ใบเสนอใหม่</b> ก่อนให้ CEO เซ็น' : ''}</span></div>`;
}
/** COO โอนแยกรายคน: แนบสลิปทีละคน · ถอดคนที่โอนไม่ได้ออก */
function personsHtml(b, ad) {
  const g0 = bGroupList(b), hasCash = g0.some((x) => x.cash);
  if (b.status !== 'coo' && !(b.status === 'ceoOk' && hasCash) && !(b.status === 'paid' && b.paidGroups)) return '';
  const g = g0, done = g.filter((x) => x.paid), paidAmt = done.reduce((t, x) => t + x.amount, 0);
  const head = b.status === 'coo' || b.status === 'ceoOk' ? `<div class="card"><div class="pp-prog"><span>จ่ายแล้ว <b class="num">${done.length}/${g.length}</b> คน · <b class="num">${fmt(paidAmt)}</b></span><small>เหลือ <b class="num">${fmt(b.total - paidAmt)}</b></small></div><div class="prog"><i style="width:${b.total ? Math.round(paidAmt / b.total * 100) : 0}%"></i></div>
    <p class="formula" style="margin:8px 0 0">${[hasCash ? 'รายการ <b>เงินสำรองจ่าย</b>: admin จ่ายเงินสดแล้วกดบันทึกได้เลย (COO ไม่ต้องโอน)' : '', g.some((x) => !x.cash) ? 'รายการโอน: COO โอนให้แต่ละคนแยกกัน แนบสลิปของคนไหน ใบของคนนั้นเดินต่อทันที' : ''].filter(Boolean).join(' · ')}</p></div>` : '';
  const card = (x) => {
    const open = ST.ppOpen === x.key, drop = ST.ppDrop === x.key, edit = ST.ppEdit === x.key;
    const items = x.items.map((i) => `<div><span>${i.ref ? `<span class="num">${esc(i.ref)}</span> ` : ''}${esc(i.title)}</span><b class="num">${fmt(i.amount)}</b></div>`).join('');
    let foot = '';
    if (x.paid && edit && ad) foot = `<div class="tform"><b>แก้ไขหลักฐานการ${x.cash ? 'จ่าย' : 'โอน'} · ${esc(x.payee)}</b>${x.paid.slip ? `<p class="formula" style="margin:0">สลิปเดิม ${fileBtn(x.paid.slip, 'ดู')}</p>` : ''}
      <div class="fgrid">${x.cash ? '' : `<div class="field"><label for="pe-slip">สลิปใหม่ (ถ้าแก้สลิป)</label><input class="inp" type="file" id="pe-slip" accept="image/*,application/pdf" style="padding-top:6px"></div>`}<div class="field"><label for="pe-date">วันที่${x.cash ? 'จ่าย' : 'โอน'}</label><input class="inp" type="date" id="pe-date" value="${x.paid.date}"></div></div>
      <div class="field"><label for="pe-note">เหตุผลที่แก้ *</label><input class="inp" id="pe-note" placeholder="เช่น แนบสลิปของคนอื่นผิดใบ"></div>
      <p class="formula" style="margin:0">ยอดเงินแก้ไม่ได้ · สลิปเดิมเก็บไว้ในประวัติ</p>
      <div style="display:flex;gap:8px"><button class="btn pri" style="flex:1" data-act="ppEditSave" data-v="${esc(x.key)}">${ms('save')}บันทึกการแก้ไข</button><button class="btn" data-act="ppEdit" data-v="">ยกเลิก</button></div></div>`;
    else if (x.paid) foot = `<div class="pp-paid"><span class="pill p-closed">${x.paid.cash ? 'จ่ายเงินสำรองจ่ายแล้ว' : 'โอนแล้ว'} ${dt(x.paid.date)}</span>${x.paid.cash ? '' : fileBtn(x.paid.slip, 'สลิป')}${x.paid.whole ? '<small>สลิปรวม</small>' : ''}${(x.paid.edits || []).length ? `<small>แก้ไข ${x.paid.edits.length} ครั้ง</small>` : ''}${ad ? `<button class="btn sm ghost" style="margin-left:auto" data-act="ppEdit" data-v="${esc(x.key)}">${ms('edit')}แก้ไข</button>` : ''}</div>`;
    else if (ad && x.cash && (b.status === 'ceoOk' || b.status === 'coo')) {
      const bal = ST.trv.pcBalance, short = x.amount - bal;
      foot = open ? `<div class="fgrid"><div class="field"><label for="pp-date">วันที่จ่าย</label><input class="inp" type="date" id="pp-date" value="${todayTH()}"></div><div class="field"><label for="pp-cnote">หมายเหตุ (ถ้ามี)</label><input class="inp" id="pp-cnote" placeholder="เช่น รับเงินสดแล้วที่ออฟฟิศ"></div></div>
        <p class="formula" style="margin:0">เงินสำรองจ่ายเหลือ <b class="num">${fmt(bal)}</b>${short > 0 ? ` · <b style="color:var(--bad)">ไม่พอ ขาด ${fmt(short)}</b> เติมก่อน` : ` → <b class="num">${fmt(bal - x.amount)}</b>`}</p>
        <button class="btn pri block" data-act="ppCash" data-v="${esc(x.key)}" ${short > 0 ? 'disabled' : ''}>${ms('payments')}ยืนยัน จ่ายเงินสด ${fmt(x.amount)}</button>`
        : `<button class="btn pri block" data-act="ppOpen" data-v="${esc(x.key)}">${ms('payments')}จ่ายเงินสำรองจ่ายแล้ว</button>`;
    }
    else if (ad && b.status === 'coo' && !x.cash) {
      if (drop) foot = `<div class="field"><label for="pp-note">เหตุผลที่ถอดออก (รายการกลับไปรอเข้าใบเสนอใหม่)</label><input class="inp" id="pp-note" placeholder="เช่น เลขบัญชีผิด · COO ยังไม่โอนคนนี้"></div><div style="display:flex;gap:8px"><button class="btn danger" style="flex:1" data-act="ppDrop" data-v="${esc(x.key)}">${ms('person_remove')}ยืนยันถอดออก</button><button class="btn" data-act="ppOpen" data-v="">ยกเลิก</button></div>`;
      else if (open) foot = `<div class="fgrid"><div class="field"><label for="pp-date">วันที่โอน</label><input class="inp" type="date" id="pp-date" value="${todayTH()}"></div><div class="field"><label for="pp-slip">สลิปการโอนของ ${esc(x.payee)}</label><input class="inp" type="file" id="pp-slip" accept="image/*,application/pdf" style="padding-top:6px"></div></div>
        <button class="btn pri block" data-act="ppSave" data-v="${esc(x.key)}">${ms('task_alt')}บันทึกการโอน ${fmt(x.amount)}</button><button class="btn ghost block sm" data-act="ppDropAsk" data-v="${esc(x.key)}">${ms('person_remove')}โอนให้คนนี้ไม่ได้? ถอดออกจากใบเสนอ</button>`;
      else foot = `<button class="btn pri block" data-act="ppOpen" data-v="${esc(x.key)}">${ms('upload')}แนบสลิปของ ${esc(x.payee)}</button>`;
    }
    const rec = ad && recEligible(b) && !x.external && x.key !== 'pcr' ? `<button class="btn sm ghost" style="align-self:flex-start;margin-top:6px" data-act="recOne" data-v="${esc(b.no + '|' + x.key)}">${ms('receipt')}พิมพ์ใบสำคัญรับเงิน</button>` : '';
    return `<div class="card pp ${x.paid ? 'paid' : ''}" data-pp="${esc(x.key)}"><div class="pp-h"><span class="pp-av">${esc(String(x.payee || '?').replace(/^(นาย|นางสาว|นาง|น\.ส\.)\s*/, '').charAt(0))}</span><span class="pp-n"><b>${esc(x.payee)}</b><small>${x.cash ? '<span class="pill p-cash">เงินสำรองจ่าย</span> admin จ่ายเงินสด' : x.external ? 'ตามใบแจ้งหนี้' : bankLine(x)}</small></span><b class="num pp-amt">${fmt(x.amount)}</b></div><div class="lines pp-items">${items}</div>${foot}${rec}</div>`;
  };
  return head + `<div class="pp-list">${g.map(card).join('')}</div>`;
}
function removedHtml(b) {
  if (!(b.removed || []).length) return '';
  return `<div class="card"><h3>${ms('person_remove')}ถอดออกจากใบเสนอ (กลับไปรอ)</h3>${b.removed.map((x) => `<div style="padding:6px 0;border-top:1px solid var(--line)">${esc(x.payee)} · ${esc(x.ref || '')} ${esc(x.title)} · <b class="num">${fmt(x.amount)}</b><br><small style="color:var(--sub)">${esc(x.removeNote)} · ${esc(x.removedByName || '')}</small></div>`).join('')}</div>`;
}
// ----- พิมพ์ A4 -----
const thDate = (s) => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${d} ${MON[m - 1]} ${y + 543}`; };
function a4Head(title, sub, right) { return `<div class="ph"><img src="img/logo.png" alt="C2TECH"><div class="co"><b>${title}</b><br>${sub}</div><div class="docno">${right}</div></div>`; }
function detailOf(x, d, pcr, idx) {
  const n = idx != null ? `${idx + 1}. ` : '';
  const head = () => `<h4>${n}${esc(kindLabel(x))}${x.ref ? ` · ${esc(x.ref)}` : ''}</h4>`;
  const row = (k, v, amt, why) => `<div class="xrow"><span>${k ? `<span class="k">${k} :</span> ` : ''}${v}${why ? `<span class="why">${why}</span>` : ''}</span><b>${fmt(amt)}</b></div>`;
  const kv = (pairs) => `<div class="kv2">${pairs.filter(Boolean).map(([k, v]) => `<span class="k">${k} :</span><span>${v}</span>`).join('')}</div>`;
  const sum = (amt) => `<div class="sumrow"><span><b class="sl">รวมเป็นเงิน</b><span class="w">(${bahtText(amt)})</span></span><b class="sv">${fmt(amt)} บาท</b></div>`;
  const place = (v) => { const p = String(v).split(' · '); return p.length > 1 ? `${esc(p.slice(0, -1).join(' · '))} <small>· ${esc(p[p.length - 1])}</small>` : esc(v); };
  const route = (stops) => `<span class="route"><span><i class="h">⌂</i>${esc(ST.settings.home.name.split(' · ')[0])} (ออกเดินทาง)</span>${stops.map((v, i) => `<span><i>${i + 1}</i>${place(v)}</span>`).join('')}<span><i class="h">↩</i>กลับ ${esc(ST.settings.home.name.split(' · ')[0])}</span></span>`;
  const people = (dd) => `${dd.travelers.length} คน · ${dd.travelers.map((t, i) => `${i + 1}) ${esc(t.name)}${t.id === dd.staffId ? ' (ผู้รับเงิน)' : ''}`).join(' ')}`;
  if (x.kind === 'pcr') return `<div class="item">${head()}<div class="xnote">ใช้ไปตั้งแต่เติมครั้งก่อน · โอนเข้า${esc(x.bank ? `${x.bank.bank} ${x.bank.no}` : '')} (บัญชีเงินสำรองจ่าย)</div>${(pcr || []).map((e) => row('', `${thDate(e.date)} · ${esc(e.note)}${e.ref ? ` <span class="cat">${esc(e.ref)}</span>` : ''}`, e.kind === 'in' ? -e.amount : e.amount)).join('')}${sum(x.amount)}</div>`;
  if (!d) return `<div class="item">${head()}<div class="xnote">${esc(x.title)}</div>${sum(x.amount)}</div>`;
  const pay = x.via === 'PC' ? `<div class="xnote">จ่ายเงินสำรองจ่าย (เงินสด) ให้: ${esc(x.payee)}</div>` : `<div class="xnote">โอนให้: ${esc(x.payee)}${x.external ? ' · ตามใบแจ้งหนี้' : x.bank ? ` · ${esc(x.bank.bank)} ${esc(x.bank.no)}` : ''}</div>`;
  if (x.kind === 'ext') { const e = (d.ext || [])[d.ext.length - 1] || {}, df = e.diff || {};
    return `<div class="item">${head()}${pay}${kv([['ชื่องาน', `<b>${esc(d.title)}</b>`], ['วันที่ (ทริปใหม่)', `${thDate(d.go)}${d.back !== d.go ? ' – ' + thDate(d.back) : ''}${df.newBack !== df.oldBack ? ` <small>(เดิมกลับ ${thDate(df.oldBack)})</small>` : ''}`], ['เส้นทางการเดินทาง', route(d.stops)], ['ชื่อผู้เดินทาง', people(d)], (d.plan || p0Of(d)).veh ? ['ยานพาหนะ', esc(vehTextPlain(d.plan))] : null, (df.added || []).length ? ['สถานที่ที่เพิ่ม', df.added.map(esc).join(', ')] : null, e.note ? ['เหตุผลที่ต่อทริป', esc(e.note)] : null])}
      ${df.fuel ? row(`${carText(d.plan, set())[0]}เพิ่ม`, `${fmt(df.km)} กม.`, df.fuel) : ''}${df.allowance ? row('ค่าเบี้ยเลี้ยงเพิ่ม', '', df.allowance) : ''}${df.hotel ? row('ค่าที่พักเพิ่ม', '', df.hotel) : ''}${(df.extras || []).map((z) => row(esc(z.cat), esc(z.desc), z.amount)).join('')}${sum(x.amount)}</div>`; }
  if (x.kind === 'topup') return `<div class="item">${head()}${pay}${kv([['ชื่องาน', `<b>${esc(d.title)}</b>`], d.type === 'TRV' ? ['วันที่', `${thDate(d.go)}${d.back !== d.go ? ' – ' + thDate(d.back) : ''}`] : null])}${row('', 'ใช้จริงตามใบเสร็จ', d.actual ? d.actual.total : 0)}${row('', 'หัก เงินที่จ่ายไปแล้ว', -d.requested)}${sum(x.amount)}</div>`;
  if (x.part && d.type !== 'ADV') { // รอบ 23: ใบแบ่งผู้รับเงิน — รายละเอียดเฉพาะส่วนของคนนี้
    const rs = recRows(x, d);
    return `<div class="item">${head()}${pay}${kv([['ชื่องาน', `<b>${esc(d.title)}</b>`], ['วันที่', `${thDate(d.go)}${d.back !== d.go ? ' – ' + thDate(d.back) : ''}`], ['เส้นทางการเดินทาง', route(d.stops)], ['ชื่อผู้เดินทาง', people(d)]])}
      ${rs.map((q) => row(REC_TAG[q.k][1], esc(String(q.sub).replace(/ · เดินทาง .*$/, '')), q.amount)).join('')}${sum(x.amount)}<div class="xnote" style="margin:6px 0 0">ส่วนของ ${esc(x.payee)} · ยอดเบิกทั้งทริป ${fmt(d.requested)} บาท (โอนรายคน)</div></div>`; }
  if (d.type === 'TRV' && d.preClear && x.kind === 'advance') { const a = d.preClear.actual || {}, p = d.plan, s = set();
    return `<div class="item">${head()}${pay}${kv([['ชื่องาน', `<b>${esc(d.title)}</b>`], ['วันที่', `${thDate(d.go)}${d.back !== d.go ? ' – ' + thDate(d.back) : ''}`], ['เส้นทางการเดินทาง', route(d.stops)], ['ชื่อผู้เดินทาง', people(d)], ['สถานะ', `<b style="color:#2f6fb0">เคลียร์แล้วก่อนโอน · โอนตามยอดใช้จริง</b> (ขอไว้ ${fmt(d.preClear.requestedOrig)})`]])}
      ${row(carText(p, s)[0] + ' (จ่ายจริง)', fuelNote(a, p), a.fuel)}${row('ค่าเบี้ยเลี้ยง', `${a.people} คน × ${a.days} วัน × ${fmt(s.allowance)}`, a.allowance)}${a.nights ? row('ค่าที่พัก (จ่ายจริง)', `${a.nights} คืน`, a.hotel) : ''}
      ${(a.extras || []).map((e) => row(esc(e.cat), esc(e.desc), e.counted)).join('')}${(a.adds || []).filter((e) => e.ok).map((e) => row(esc(e.cat), `${esc(e.desc)} (ซื้อเพิ่มระหว่างทาง)`, e.amount)).join('')}${sum(x.amount)}</div>`; }
  if (d.type === 'TRV') { const p = d.plan, s = set();
    return `<div class="item">${head()}${pay}${kv([['ชื่องาน', `<b>${esc(d.title)}</b>`], ['วันที่', `${thDate(d.go)}${d.back !== d.go ? ' – ' + thDate(d.back) : ''} (${p.days} วัน ${p.nights} คืน)`], ['เส้นทางการเดินทาง', route(d.stops)], ['ชื่อผู้เดินทาง', people(d)], (d.plan || p0Of(d)).veh ? ['ยานพาหนะ', esc(vehTextPlain(d.plan))] : null, d.kmReason ? ['หมายเหตุระยะทาง', esc(d.kmReason)] : null])}
      ${(() => { const c = carText(p, s); return row(c[0], c[1], p.fuel); })()}${row('ค่าเบี้ยเลี้ยง', `${p.people} คน × ${p.days} วัน × ${fmt(s.allowance)}`, p.allowance)}
      ${p.nights ? row('ค่าที่พัก', `${p.paidNights != null ? p.paidNights : p.nights} คืน × ${roomsLine(roomRatesOf(p))}${p.hotelOver || (p.roomList || []).some((r) => r.over) ? ` <span class="cat">(เกณฑ์ ${fmt(s.hotel)}/ห้อง)</span>` : ''}`, p.hotel, [roomWhy(p) ? `เหตุผล: ${roomWhy(p)}` : '', skipText(p)].filter(Boolean).join(' · ')) : ''}
      ${(p.extras || []).map((e) => row(esc(e.cat), esc(e.desc), e.amount)).join('')}${sum(x.amount)}</div>`; }
  if (d.type === 'ADV') return `<div class="item">${head()}${pay}${kv([['เรื่อง', `<b>${esc(d.title)}</b>`], d.customer ? ['ลูกค้า', esc(d.customer)] : null, ['วันที่', thDate(d.go)]])}${d.items.map((i) => row('', esc(i.desc), i.amount)).join('')}${sum(x.amount)}<div class="xnote" style="margin:6px 0 0">หลังใช้จริง ทีมงานต้องเคลียร์ด้วยใบเสร็จภายใน ${set().clearDue} วัน</div></div>`;
  return `<div class="item">${head()}${pay}${kv([['รายการ', `<b>${esc(d.title)}</b>`], d.cat ? ['หมวด', esc(d.cat)] : null, ['วันที่', thDate(d.go)], ['หลักฐาน', docFiles(d).length ? `แนบใบเสร็จ/ใบแจ้งหนี้ในระบบแล้ว ${docFiles(d).length} ไฟล์` : 'ยังไม่มีไฟล์แนบในระบบ (แนบภายหลังได้)']])}${row('', esc(d.title), d.requested)}${sum(x.amount)}</div>`;
}
async function apvPrint(no) {
  const r = await api('apvGet', { no }); const b = r.batch;
  if (isAdmin() && b.status === 'ceo') { api('apvPrinted', { no }).catch(() => {}); const lb = ST.apv && ST.apv.batches.find((x) => x.no === no); if (lb) lb.printedAt = new Date().toISOString(); }
  const groups = bGroupList(b);
  const rows = groups.map((g, gi) => `<tr class="pg"><td>${gi + 1}</td><td colspan="2"><b>${esc(g.payee)}</b> <small>${g.cash ? '· <b>เงินสำรองจ่าย (admin จ่ายเงินสด)</b>' : g.external ? '· ตามใบแจ้งหนี้' : g.bank ? `· ${esc(g.bank.bank)} ${esc(g.bank.no)}` : ''}</small>${g.items.some((x) => x.bankPending) ? `<br><span style="font-size:11.5px;color:#9A3B30">* บัญชีเพิ่งเปลี่ยน · ยืนยันกับเจ้าตัวแล้ว</span>` : ''}</td><td style="text-align:right"><b>${fmt(g.amount)}</b></td><td></td><td style="text-align:center"><span class="box"></span></td></tr>`
    + g.items.map((x, ii) => `<tr><td style="color:#6b746e;font-size:11px">${gi + 1}.${ii + 1}</td><td colspan="2">${esc(kindLabel(x))}${x.ref ? ` · ${esc(x.ref)}` : ''}<br><small>${esc(x.title)}${x.preClear ? ` <span style="color:#2f6fb0">(เคลียร์แล้ว · ยอดตามใช้จริง · ขอไว้ ${fmt(x.preClear.orig)})</span>` : ''}</small></td><td style="text-align:right">${fmt(x.amount)}</td><td style="text-align:center">${b.ceoApp ? '<b style="color:#2E7D4F">✓</b>' : '<span class="box"></span>'}</td><td></td></tr>`).join('')).join('')
    + (b.removed || []).map((x) => `<tr class="drop"><td>–</td><td colspan="2"><s>${esc(kindLabel(x))}${x.ref ? ` · ${esc(x.ref)}` : ''}</s> · <s>${esc(x.payee)}</s><br><small>${esc(x.title)} · ${esc(x.removeNote || 'ถอดออก')}</small></td><td style="text-align:right"><s>${fmt(x.amount)}</s></td><td style="text-align:center;color:#B83A30;font-size:11px">ถอดออก</td><td></td></tr>`).join('')
    + (b.dropped || []).map((x) => `<tr class="drop"><td>–</td><td colspan="2"><s>${esc(kindLabel(x))}${x.ref ? ` · ${esc(x.ref)}` : ''}</s> · <s>${esc(x.payee)}</s><br><small>${esc(x.title)}${x.ceoNote ? ` · CEO: ${esc(x.ceoNote)}` : ''}</small></td><td style="text-align:right"><s>${fmt(x.amount)}</s></td><td style="text-align:center;color:#B83A30;font-size:11px">ไม่อนุมัติ</td><td></td></tr>`).join('');
  const p1 = `<div class="a4">${a4Head('บริษัท ซีทูเทค จำกัด', '99/3 หมู่ 9 ต.วังไก่เถื่อน อ.หันคา จ.ชัยนาท 17130', `<b>ใบเสนออนุมัติเบิกจ่าย</b>เลขที่ ${b.no}<br>วันที่ ${thDate(b.date)}`)}
    <p style="margin:0 0 12px;line-height:1.7">เรียน ประธานเจ้าหน้าที่บริหาร (CEO)<br>ขออนุมัติเบิกจ่ายตามรายการด้านล่าง โดยโอนเงินจากบัญชีบริษัท${groups.some((g) => g.cash) ? ' และจ่ายจากเงินสำรองจ่าย (ระบุในรายการ)' : ''}</p>
    <table style="width:100%;border-collapse:collapse"><thead><tr><th style="width:26px">ที่</th><th style="text-align:left" colspan="2">ผู้รับเงิน / รายการ</th><th style="text-align:right">จำนวนเงิน</th><th style="width:48px">CEO<br>อนุมัติ</th><th style="width:48px">COO โอน/<br>จ่ายแล้ว</th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td></td><td colspan="2"><b>รวม ${groups.length} คน · ${b.items.length} รายการ</b></td><td style="text-align:right"><b>${fmt(b.total)}</b></td><td></td><td></td></tr></tfoot></table>
    <div class="words">(${bahtText(b.total)})</div>
    <div style="font-size:12px;color:#4a4a48">เอกสารแนบ: รายละเอียดแต่ละรายการ รายการละ 1 หน้า (หน้า 2–${b.items.length + 1})${groups.some((g) => g.cash) ? ' · รายการเงินสำรองจ่าย admin จ่ายเงินสดหลัง CEO อนุมัติ (COO ไม่ต้องโอน)' : ''}${r.fullBank ? '' : ' · เลขบัญชีแสดงบางส่วน (ให้ผู้ดูแลเลขบัญชีพิมพ์เพื่อแสดงเต็ม)'}</div>
    <div style="font-size:12.5px;margin-top:14px">หมายเหตุ CEO: ...........................................................................................................................</div>
    <div class="signs"><div class="sign"><b>ผู้จัดทำ</b><div class="ln">( ${esc(b.createdByName)} )</div><small>วันที่ ......../......../........</small></div>${b.ceoApp ? `<div class="sign"><b>CEO อนุมัติ</b><span class="estamp">✓ อนุมัติทางอิเล็กทรอนิกส์<br>${esc(b.ceoApp.name)}<br>${thDate(b.ceoApp.at.slice(0, 10))} · ${new Date(b.ceoApp.at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })} น.</span></div>` : `<div class="sign"><b>CEO อนุมัติ</b><div class="ln">( .............................................. )</div><small>วันที่ ......../......../........</small></div>`}</div>${b.ceoApp ? `<div class="eref">CEO ยืนยันตัวตนด้วยรหัสผ่านในระบบ C2-Pay · รหัสอ้างอิง ${esc(b.ceoApp.ref)}</div>` : ''}
    <div class="pfoot"><span>C2-Pay · ${b.no}</span><span>หน้า 1/${b.items.length + 1}</span></div></div>`;
  // รอบ 20: รายละเอียดแนบ แยกรายการละ 1 หน้า (หน้าแรก/ใบปะหน้าคงเดิม) — admin แยกเก็บแฟ้มหรือให้เซ็นรายใบได้
  const nP = b.items.length + 1;
  const p2 = b.items.map((x, i) => `<div class="a4">${a4Head('รายละเอียดประกอบใบเสนอ', `${b.no} · รายการที่ ${i + 1} จาก ${b.items.length} · รวมทั้งใบเสนอ ${fmt(b.total)} บาท`, `<b>รายละเอียด</b>${esc(x.ref || '')}`)}${detailOf(x, r.docs[x.ref], r.pcr, i)}<div class="pfoot"><span>C2-Pay · ${b.no} · ${esc(x.ref || kindLabel(x))}</span><span>หน้า ${i + 2}/${nP}</span></div></div>`).join('');
  let pv = $('#printv'); if (!pv) { pv = document.createElement('div'); pv.id = 'printv'; pv.className = 'printv'; document.body.appendChild(pv); }
  pv.innerHTML = `<div class="pbar"><b>${b.no}</b><small>ใบเสนอ CEO · A4 ${nP} หน้า (รายละเอียดรายการละ 1 หน้า)</small><span style="margin-left:auto;display:flex;gap:8px"><button class="btn pri sm" data-act="doPrint">${ms('print')}พิมพ์ / บันทึก PDF</button><button class="btn sm" data-act="closePrint">${ms('close')}ปิด</button></span></div><div class="pages">${p1}${p2}</div>`;
  pv.classList.add('on'); fitPrint();
}

// ======================================================================
// รอบ 3: สร้างใบใหม่ (ADV / RMB / EXP) · เคลียร์เงินทดรอง · สมุดค่าใช้จ่าย · เงินสำรองจ่ายเต็ม
// ======================================================================
const TYPE_LABEL = { TRV: 'ค่าเดินทาง', ADV: 'เงินทดรอง', RMB: 'เบิกคืน', EXP: 'ค่าใช้จ่ายบริษัท' };
const tpill = (t) => `<span class="tpill t-${t || 'TRV'}">${t || 'TRV'}</span>`;
const SRC_LABEL = { PC: 'เงินสำรองจ่าย', BANK: 'โอนจากบัญชี' };
const cats = () => ST.settings.cats || [];
const opts = (list, cur) => list.map((x) => { const [v, l] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`; }).join('');
const srcPick = (name, cur, note) => `<div class="srcpick"><label><input type="radio" name="${name}" value="PC" ${cur === 'PC' ? 'checked' : ''}> เงินสำรองจ่าย<br><small style="color:var(--sub)">เหลือ ${fmt(ST.trv.pcBalance)}</small></label><label><input type="radio" name="${name}" value="BANK" ${cur === 'BANK' ? 'checked' : ''}> โอนจากบัญชี<br><small style="color:var(--sub)">${note || 'เข้ารายการรอโอน'}</small></label></div>`;
/** บรรทัดรองของการ์ดใบ (ไม่ใช่ TRV ไม่มีเส้นทาง) */
const subLine = (d) => !d.type || d.type === 'TRV' ? `${dRange(d.go, d.back)} · ${(d.stops || []).map(place).join(' → ')}` : `${dt(d.go)} · ${esc(TYPE_LABEL[d.type])}${d.customer ? ' · ' + esc(d.customer) : ''}${d.cat ? ' · ' + esc(d.cat) : ''}`;
const whoOf = (d) => d.type === 'EXP' ? (d.payee || 'ค่าใช้จ่ายบริษัท') : d.staffName;

// ---------- สร้างใบใหม่ ----------
function newNf(t) {
  const people = ST.trv.people || [];
  const firstStaff = (people.find((p) => p.id !== ST.me.id) || people[0] || {}).id || '';
  return { type: t, staffId: firstStaff, customer: '', title: '', date: todayTH(), items: [{ desc: '', amount: '' }], cat: t === 'EXP' ? (cats().find((c) => /สำนักงาน|ค่าไฟ|สาธารณูปโภค/.test(c)) || cats()[0]) : cats()[0], amount: '', payee: '', src: 'PC', file: null };
}
function vNew() {
  const w = needTrv(); if (w) return w;
  if (!isAdmin()) { ST.view = 'home'; return vMyTrips(); }
  const t = ST.nfType || 'ADV'; const f = ST.nf && ST.nf.type === t ? ST.nf : (ST.nf = newNf(t));
  const tiles = [['TRV', 'route', 'ค่าเดินทาง', 'คำนวณน้ำมัน เบี้ยเลี้ยง ที่พักให้'], ['ADV', 'request_quote', 'เงินทดรอง', 'ใส่รายการและยอดประมาณ แล้วเคลียร์ด้วยใบเสร็จ'], ['RMB', 'receipt', 'เบิกคืน', 'ทีมงานสำรองจ่ายไปก่อน'], ['EXP', 'storefront', 'ค่าใช้จ่ายบริษัท', 'บริษัทจ่ายตรง ลงสมุดค่าใช้จ่าย'], ['PC', 'savings', 'เติมเงินสำรองจ่าย', 'เพิ่มยอดกองทุน / ตรวจนับ']];
  const types = `<div class="types">${tiles.map(([k, i, l, sm]) => `<button class="type ${t === k ? 'on' : ''}" data-act="nfType" data-v="${k}">${ms(i)}<b>${l}</b><small>${sm}</small></button>`).join('')}</div>`;
  const people = ST.trv.people || [];
  const staff = `<div class="field"><label for="n-staff">${t === 'RMB' ? 'ทีมงานที่สำรองจ่าย' : 'ทีมงานที่รับเงิน'}</label><select class="sel" id="n-staff" data-nf="staffId"><option value="">— เลือก —</option>${opts(people.map((p) => [p.id, p.name + (p.hasBank ? '' : ' (ยังไม่มีบัญชี)')]), f.staffId)}</select></div>`;
  const fileF = (lab) => `<div class="field"><label for="n-file">${lab}</label><input class="inp" type="file" id="n-file" accept="image/*,application/pdf" style="padding-top:6px"></div>`;
  let form = '', side = '';
  if (t === 'ADV') {
    const tot = f.items.reduce((a, i) => a + (Number(i.amount) || 0), 0);
    form = `<div class="fgrid">${staff}
      <div class="field"><label for="n-cust">ลูกค้า / หน้างาน (ถ้ามี)</label><input class="inp" id="n-cust" data-nf="customer" list="n-custs" value="${esc(f.customer)}"><datalist id="n-custs">${(ST.settings.customers || []).map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist></div>
      <div class="field full"><label for="n-title">เบิกไปทำอะไร</label><input class="inp" id="n-title" data-nf="title" placeholder="เช่น ซื้ออะไหล่ซ่อมเครื่องหน้างาน" value="${esc(f.title)}"></div>
      <div class="field"><label for="n-date">วันที่</label><input class="inp" type="date" id="n-date" data-nf="date" value="${f.date}"></div>
      <div class="field full"><label>รายการและยอดประมาณ</label><div class="items">${f.items.map((i, n) => `<div class="irow two"><input class="inp" id="ni-d-${n}" data-nfi="${n}:desc" placeholder="รายการ" value="${esc(i.desc)}"><input class="inp num" id="ni-a-${n}" type="number" inputmode="decimal" data-nfi="${n}:amount" placeholder="บาท" value="${esc(i.amount)}"><button class="xbtn" data-act="nfItemDel" data-v="${n}" aria-label="ลบรายการ" ${f.items.length < 2 ? 'disabled' : ''}>${ms('close', 'style="font-size:18px"')}</button></div>`).join('')}
        <button class="btn sm" style="align-self:flex-start" data-act="nfItemAdd">${ms('add')}เพิ่มรายการ</button></div></div>
      <div class="field full"><label>จ่ายเงินจาก</label>${srcPick('n-src', f.src, 'ต้องมีบัญชีรับโอน')}</div></div>`;
    side = `<h3>${ms('calculate')}ยอดเงินทดรอง</h3><div style="display:flex;justify-content:space-between;align-items:baseline;margin:4px 0 6px"><span id="nfCnt">${f.items.filter((i) => i.desc && Number(i.amount) > 0).length} รายการ</span><span class="big" id="nfTot">${fmt(tot)}</span></div><p class="formula">ทีมงานใช้จริงแล้วส่งใบเสร็จ · admin เคลียร์ → คืนส่วนที่เหลือ หรือจ่ายเพิ่มส่วนที่เกิน</p>`;
  }
  if (t === 'RMB') {
    form = `<div class="fgrid">${staff}
      <div class="field"><label for="n-date">วันที่ในใบเสร็จ</label><input class="inp" type="date" id="n-date" data-nf="date" value="${f.date}"></div>
      <div class="field full"><label for="n-title">จ่ายค่าอะไร</label><input class="inp" id="n-title" data-nf="title" placeholder="เช่น ค่าส่งอะไหล่" value="${esc(f.title)}"></div>
      <div class="field"><label for="n-cat">หมวด</label><select class="sel" id="n-cat" data-nf="cat">${opts(cats(), f.cat)}</select></div>
      <div class="field"><label for="n-amt">ยอดเงิน (บาท)</label><input class="inp num" type="number" inputmode="decimal" id="n-amt" data-nf="amount" value="${esc(f.amount)}"></div>
      ${fileF('รูปใบเสร็จ')}</div>`;
    side = `<h3>${ms('receipt')}ใบเบิกคืน</h3><div style="display:flex;justify-content:space-between;align-items:baseline;margin:4px 0 6px"><span>ยอดคืนทีมงาน</span><span class="big" id="nfTot">${fmt(Number(f.amount) || 0)}</span></div><p class="formula">บันทึกเป็น "รอจ่ายคืน" · กดจ่ายคืนภายหลังได้ทั้งเงินสำรองจ่ายหรือโอน · ลงสมุดค่าใช้จ่ายเมื่อจ่ายแล้ว</p>`;
  }
  if (t === 'EXP') {
    form = `<div class="fgrid">
      <div class="field full"><label for="n-title">รายการ</label><input class="inp" id="n-title" data-nf="title" placeholder="เช่น ค่าไฟสำนักงาน ต.ค." value="${esc(f.title)}"></div>
      <div class="field full"><label for="n-payee">จ่ายให้ (ร้านค้า / บริษัท)</label><input class="inp" id="n-payee" data-nf="payee" placeholder="เช่น การไฟฟ้าส่วนภูมิภาค" value="${esc(f.payee)}"></div>
      <div class="field"><label for="n-cat">หมวด</label><select class="sel" id="n-cat" data-nf="cat">${opts(cats(), f.cat)}</select></div>
      <div class="field"><label for="n-date">วันที่จ่าย</label><input class="inp" type="date" id="n-date" data-nf="date" value="${f.date}"></div>
      <div class="field"><label for="n-amt">ยอดเงิน (บาท)</label><input class="inp num" type="number" inputmode="decimal" id="n-amt" data-nf="amount" value="${esc(f.amount)}"></div>
      <div class="field"><label for="n-file">บิล / ใบแจ้งหนี้ (ไม่บังคับ · เลือกได้หลายไฟล์ · แนบเพิ่มภายหลังได้)</label><input class="inp" type="file" id="n-file" multiple accept="image/*,application/pdf" style="padding-top:6px"></div>
      <div class="field full"><label>จ่ายจาก</label>${srcPick('n-src', f.src, 'ลงสมุดเมื่อแนบสลิปแล้ว')}</div></div>`;
    side = `<h3>${ms('storefront')}ค่าใช้จ่ายบริษัท</h3><div style="display:flex;justify-content:space-between;align-items:baseline;margin:4px 0 6px"><span>ยอดเงิน</span><span class="big" id="nfTot">${fmt(Number(f.amount) || 0)}</span></div><p class="formula">เงินสำรองจ่าย: ตัดเงินและลงสมุดทันที · โอน: เข้ารายการรอโอน ลงสมุดเมื่อบันทึกโอนพร้อมสลิป</p>`;
  }
  const btn = { ADV: 'สร้างใบเงินทดรอง', RMB: 'บันทึกใบเบิกคืน', EXP: 'บันทึกค่าใช้จ่าย' }[t];
  return `${types}<div class="grid g2"><div class="card">${form}</div><div class="card calc">${side}<button class="btn pri block" style="margin-top:12px" data-act="nfSave">${ms('check')}${btn}</button><button class="btn ghost block" style="margin-top:6px" data-act="nfReset">ล้างฟอร์ม</button></div></div>`;
}
async function nfSave(b) {
  const f = ST.nf, t = f.type;
  const chk = [];
  if (t !== 'EXP') chk.push(['#n-staff', 'ทีมงาน']);
  chk.push(['#n-title', t === 'EXP' ? 'รายการ' : 'เรื่องที่เบิก'], ['#n-date', 'วันที่']);
  if (t === 'ADV') {
    const filled = f.items.filter((i) => i.desc.trim() || i.amount !== '');
    if (!filled.length) chk.push(['#ni-d-0', 'รายการ'], ['#ni-a-0', 'ยอดประมาณ', vMoney]);
    f.items.forEach((i, n) => { if (i.desc.trim() || i.amount !== '') chk.push([`#ni-d-${n}`, `รายการที่ ${n + 1}`], [`#ni-a-${n}`, `ยอดรายการที่ ${n + 1}`, vMoney]); });
  } else if (t === 'EXP') chk.push(['#n-amt', 'ยอดเงิน', vMoney]);
  else chk.push(['#n-amt', 'ยอดเงิน', vMoney], ['#n-file', 'ไฟล์ใบเสร็จ', vFileOk]);
  if (t === 'EXP' && f.src === 'BANK') chk.push(['#n-payee', 'จ่ายให้ (ผู้รับโอน)']);
  if (!need(chk)) return;
  await busy(b, async () => {
    const file = t === 'ADV' || t === 'EXP' ? null : await fileOf($('#n-file'));
    const files = t === 'EXP' ? await filesOf($('#n-file')) : undefined;
    const form = { staffId: f.staffId, customer: f.customer, title: f.title, date: f.date, items: f.items, cat: f.cat, amount: f.amount, payee: f.payee, src: f.src };
    const r = await api('docCreate', { type: t, form, file, files });
    ST.nf = null; await reloadTrv(); ST.pc = null; ST.ledger = null; ST.payq = null;
    ST.view = 'claims'; render(); drawDoc(r.no);
    toast(`${t === 'RMB' ? `บันทึก ${r.no} · รอจ่ายคืน` : `${t === 'EXP' ? 'บันทึก' : 'สร้าง'} ${r.no}`} · ${t === 'RMB' ? '' : f.src === 'PC' ? 'จ่ายเงินสำรองจ่ายแล้ว (ไม่ผ่าน CEO)' : 'เข้ารายการรอเข้าใบเสนอ CEO'}`);
  });
}

// ---------- รายละเอียดใบที่ไม่ใช่ TRV ----------
/** เส้นทางแบบไทม์ไลน์: จุดเริ่ม → สถานที่ (ชื่อ + จังหวัด) → กลับ · ระยะแต่ละช่วงถ้ามี */
function routeCard(d, mapBtn) {
  const home = esc(ST.settings.home.name.split(' · ')[0]);
  const legs = Array.isArray(d.kmLegs) && d.kmLegs.length === d.stops.length + 1 ? d.kmLegs : null;
  const nm = (x) => { const p = String(x).split(' · '); return p.length > 1 ? { n: p.slice(0, -1).join(' · '), a: p[p.length - 1] } : { n: String(x), a: '' }; };
  const leg = (i) => legs ? `<span class="rt-leg">${fmt(legs[i])} กม.</span>` : '';
  const src = d.kmSrc === 'google' ? 'Google Maps' : d.kmSrc === 'osrm' ? 'OSRM' : d.kmSrc === 'ors' ? 'OpenRouteService' : d.kmSrc === 'est' ? 'ค่าประมาณ' : 'กรอกเอง';
  return `<div class="card"><h3>${ms('route')}เส้นทาง<span class="r">${d.stops.length} แห่ง · ${fmt(d.plan.km)} กม.</span></h3><ol class="rtl">
    <li class="rt-home">${ms('home', 'class="rt-dot"')}<div><b>${home}</b><small>ออกเดินทาง · ${dt(d.go)}</small></div></li>
    ${d.stops.map((x, i) => { const v = nm(x); return `<li>${leg(i)}<span class="rt-dot rt-n">${i + 1}</span><div><b>${esc(v.n)}</b>${v.a ? `<small>${ms('location_on', 'style="font-size:13px;vertical-align:-2px"')}${esc(v.a)}</small>` : ''}</div></li>`; }).join('')}
    <li class="rt-home">${leg(d.stops.length)}${ms('keyboard_return', 'class="rt-dot"')}<div><b>กลับ ${home}</b><small>${dt(d.back)}</small></div></li></ol>
    <div class="rt-foot"><span class="formula">ระยะจาก ${src}${d.kmReason ? ` · แก้เอง: ${esc(d.kmReason)}` : ''}</span>${mapBtn || ''}</div></div>`;
}
/** การ์ดต่อทริปในรายละเอียดใบ */
function extCards(d) {
  const dl = (x) => { const p = []; if (x.added && x.added.length) p.push(`เพิ่มสถานที่: ${x.added.map(esc).join(', ')}`); if (x.newBack !== x.oldBack) p.push(`กลับ ${dt(x.oldBack)} → ${dt(x.newBack)}`); if (x.addPeople && x.addPeople.length) p.push(`เพิ่มคน: ${x.addPeople.map(esc).join(', ')}`); if (x.km) p.push(`${x.km > 0 ? '+' : ''}${fmt(x.km)} กม.`); (x.extras || []).forEach((e) => p.push(`${esc(e.desc)} ${fmt(e.amount)}`)); return p.join(' · '); };
  const brk = (x) => `<div class="lines" style="margin-top:6px">${x.fuel ? `<div><span>${carText(d.plan, set())[0]}เพิ่ม</span><b>${fmt(x.fuel)}</b></div>` : ''}${x.allowance ? `<div><span>เบี้ยเลี้ยงเพิ่ม</span><b>${fmt(x.allowance)}</b></div>` : ''}${x.hotel ? `<div><span>ที่พักเพิ่ม</span><b>${fmt(x.hotel)}</b></div>` : ''}${(x.extras || []).length ? `<div><span>ค่าใช้จ่ายอื่นเพิ่ม</span><b>${fmt(x.extras.reduce((t, e) => t + e.amount, 0))}</b></div>` : ''}</div>`;
  let h = '';
  if (d.extReject && !d.extReq) h += `<div class="banner warn">${ms('block')}<span>ไม่อนุมัติต่อทริป: <b>${esc(d.extReject)}</b></span></div>`;
  if (d.extReq) h += `<div class="card" style="border-color:var(--warn)"><h3>${ms('add_location_alt')}คำขอต่อทริป · รออนุมัติ<span class="r">+${fmt(d.extReq.amount)} บาท</span></h3><p style="margin:0">${dl(d.extReq.diff)}</p>${brk(d.extReq.diff)}<p class="formula" style="margin:6px 0 0">ขอโดย ${esc(d.extReq.byName)} · ${dtTime(d.extReq.at)}${d.extReq.note ? ` · ${esc(d.extReq.note)}` : ''}</p></div>`;
  if (d.extPay) h += `<div class="banner info">${ms('approval')}<span>ต่อทริปอนุมัติแล้ว · รอ${d.extPay.via === 'PC' ? 'เสนอ CEO แล้วจ่ายเงินสด' : 'โอน'}เพิ่ม <b class="num">${fmt(d.extPay.amount)}</b> บาท${d.extPay.batch ? ` · อยู่ในใบเสนอ ${esc(d.extPay.batch)}` : ''}${d.extPay.ceoNote ? ` · CEO: ${esc(d.extPay.ceoNote)}` : ''}</span></div>`;
  if ((d.ext || []).length) h += `<div class="card"><h3>${ms('history_edu')}ต่อทริปแล้ว ${d.ext.length} ครั้ง</h3><div class="lines">${d.ext.map((e, i) => `<div><span>ครั้งที่ ${i + 1} · ${dl(e.diff)}<br><span class="f">${e.src === 'PC' ? 'จ่ายเงินสำรองจ่าย' : e.src === 'BANK' ? (e.paid ? `โอนแล้ว ${e.paid.batch || ''}` : 'รอโอน') : 'ไม่มีเงินเพิ่ม'} · อนุมัติโดย ${esc(e.approvedByName)}</span></span><b>+${fmt(e.amount)}</b></div>`).join('')}</div></div>`;
  return h;
}
const VK_LABEL = { RV: 'ใบรับเงิน', PV: 'ใบสำคัญจ่าย', CL: 'ใบสรุปการเคลียร์' };
const voucherBtn = (d) => d.actual && ['TRV', 'ADV'].includes(d.type || 'TRV') && ['refund', 'topup', 'closed'].includes(d.status) && (isAdmin() || (isCeo() && d.vno)) ? `<button class="btn block" data-act="voucher" data-v="${d.no}">${ms('receipt_long')}พิมพ์${VK_LABEL[d.vkind || (d.diff < 0 ? 'RV' : d.diff > 0 ? 'PV' : 'CL')]}${d.vno ? ` ${esc(d.vno)}` : ' (A4)'}</button>` : '';
/** รอบ 16: รายงานใบที่จ่ายจากเงินสำรองจ่ายโดยไม่ผ่าน CEO (ADV / EXP / RMB) — admin ผู้จัดทำลงนามคนเดียว */
const isPcDirect = (d) => ['ADV', 'EXP', 'RMB'].includes(d.type) && d.paidFrom === 'PC' && d.payment && !d.payment.batch;
/** รอบ 21: รายงานรายใบ (ทุกประเภท ทุกสถานะ) — admin / CEO */
const pcRptBtn = (d) => (isAdmin() || isCeo()) ? `<button class="btn block" data-act="docReport" data-v="${d.no}">${ms('print')}พิมพ์รายงานใบนี้ (A4)</button>` : '';
const plainText = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
async function docReport(no) {
  const d = doc(no); if (!d) return;
  const s = set(), trv = (d.type || 'TRV') === 'TRV', p = d.plan || {}, a = d.actual, tl = d.timeline || [];
  // ใบเสนอที่เกี่ยวกับใบนี้ (เงินเบิก · ต่อทริป · ส่วนต่าง) → ใช้เวลา CEO อนุมัติจริงจากใบเสนอ
  const bnos = [...new Set([d.batch, d.payment && d.payment.batch, d.extPay && d.extPay.batch, d.settle && d.settle.batch, ...(d.ext || []).map((e) => e.paid && e.paid.batch), ...(d.payouts || []).map((x) => x.batch)].filter(Boolean))];
  const B = {}; for (const n of bnos) { try { B[n] = (await api('apvGet', { no: n })).batch; } catch (e) { /* ใบเสนอถูกลบ/ไม่มีสิทธิ์ ข้ามได้ */ } }
  const ceoOf = (b) => !b ? '' : b.ceoSkip ? 'ไม่ต้องเสนอ CEO' : b.ceoApp ? `CEO อนุมัติ · ${esc(b.ceoApp.name)}` : b.ceoAt ? 'CEO อนุมัติ (เซ็นกระดาษ)' : 'รอ CEO อนุมัติ';
  const ceoAt = (b) => b && (b.ceoApp ? b.ceoApp.at : b.ceoAt) || '';
  const r = (k, sub, v, cls) => `<div class="rr${cls ? ' ' + cls : ''}"><span>${k}${sub ? ` <small>${sub}</small>` : ''}</span><span class="num">${v}</span></div>`;
  const st = plainText(statusPill(d)) || d.status;
  // 1. ข้อมูล
  const info = trv ? `<div class="rkv"><span>ชื่องาน</span><span>${esc(d.title)}</span><span>ผู้รับเงิน</span><span>${esc(d.staffName)}</span>
      <span>วันที่</span><span>${thDate(d.go)}${d.back !== d.go ? ' – ' + thDate(d.back) : ''} (${p.days} วัน ${p.nights} คืน)</span><span>ผู้เดินทาง</span><span>${(d.travelers || []).length} คน · ${(d.travelers || []).map((t) => esc(String(t.name).split(' ')[0])).join(', ')}</span>
      <span>เส้นทาง</span><span>${esc(String(ST.settings.home.name).split(' · ')[0])} → ${(d.stops || []).map((x) => esc(String(x).split(' · ')[0])).join(' → ')} → กลับ · ${fmt(p.km)} กม.</span><span>รถ</span><span>${esc(vehTextPlain(p) || '—')}</span></div>`
    : `<div class="rkv"><span>${d.type === 'EXP' ? 'รายการ' : 'เรื่อง'}</span><span>${esc(d.title)}</span><span>${d.type === 'EXP' ? 'จ่ายให้' : d.type === 'RMB' ? 'ผู้สำรองจ่าย' : 'ผู้รับเงิน'}</span><span>${esc(whoOf(d) || '—')}</span>
      <span>วันที่</span><span>${thDate(d.go)}</span><span>${d.cat ? 'หมวด' : d.customer ? 'ลูกค้า' : ''}</span><span>${esc(d.cat || d.customer || '')}</span></div>`;
  // 2. รายการที่ขอเบิก (ใบเดินทาง: แผนก่อนต่อทริป + ต่อทริปแต่ละครั้ง)
  let req;
  if (trv) {
    const ext = d.ext || [], p0 = ext.length && ext[0].snap ? ext[0].snap.plan : p, base = ext.length && ext[0].snap ? ext[0].snap.requested : d.requested, c = carText(p0, s);
    req = r(c[0], c[1], fmt(p0.fuel)) + r('เบี้ยเลี้ยง', `${p0.people} คน × ${p0.days} วัน × ${fmt(s.allowance)}`, fmt(p0.allowance))
      + (p0.nights ? r('ที่พัก', `${p0.paidNights != null ? p0.paidNights : p0.nights} คืน × ${roomsLine(roomRatesOf(p0))}`, fmt(p0.hotel)) + (roomWhy(p0) || skipText(p0) ? `<div class="rwhy">${[roomWhy(p0), skipText(p0)].filter(Boolean).join(' · ')}</div>` : '') : '')
      + (p0.extras || []).map((e) => r(esc(e.desc), esc(e.cat), fmt(e.amount))).join('')
      + (ext.length ? r('รวมตอนขอ', '', fmt(base), 'sub') : '')
      + ext.map((e, i) => r(`ต่อทริป ครั้งที่ ${i + 1}`, esc([(e.diff && e.diff.added || []).length ? `เพิ่ม ${e.diff.added.length} สถานที่` : '', e.diff && e.diff.newBack !== e.diff.oldBack ? `กลับ ${thDate(e.diff.newBack)}` : '', e.note || ''].filter(Boolean).join(' · ')), fmt(e.amount))).join('')
      + (d.extReq ? r('ต่อทริป (รออนุมัติ)', '', `+${fmt(d.extReq.amount)}`, 'mut') : '')
      + r('รวมเบิก', '', fmt(d.requested), 'tot');
  } else if (d.type === 'ADV') req = (d.items || []).map((x) => r(esc(x.desc), '', fmt(x.amount))).join('') + r('รวมเงินทดรอง', '', fmt(d.requested), 'tot');
  else req = r(esc(d.title), esc(d.cat || ''), fmt(d.requested)) + r('รวม', '', fmt(d.requested), 'tot');
  // 3. การอนุมัติและการจ่าย
  const ap = tl.find((t) => /^อนุมัติ/.test(t.text) || /สร้าง|บันทึก/.test(t.text));
  const pay = d.payment, payB = B[(pay && pay.batch) || d.batch];
  let flow = ap ? r(`admin ${/^อนุมัติ/.test(ap.text) ? 'อนุมัติ' : 'บันทึก'} · ${esc(ap.byName || '')}`, tTime(ap.at), `ช่องทาง: ${d.paidFrom === 'PC' ? 'เงินสำรองจ่าย' : 'โอนเข้าบัญชี'}`, 'mutv') : '';
  if (payB) flow += r(`ใบเสนอ ${esc(payB.no)} · ${ceoOf(payB)}`, ceoAt(payB) ? tTime(ceoAt(payB)) : '', fmt((payB.items || []).filter((x) => x.ref === d.no && !x.ext).reduce((t, x) => t + x.amount, 0) || d.requested));
  else if (isPcDirect(d)) flow += r('ไม่ต้องเสนอ CEO', 'จ่ายเงินสำรองจ่ายโดยตรง', '', 'mutv');
  if (pay) flow += r(pay.src === 'PC' || d.paidFrom === 'PC' ? `จ่ายเงินสำรองจ่าย (เงินสด)${pay.byName ? ' · ' + esc(pay.byName) : ''}` : `โอนแล้ว · ${esc(pay.bank || '')}`, thDate(pay.date), pay.slip ? 'มีสลิป' : '', 'mutv');
  else if (!d.cancelled && ['approve', 'submitted', 'returned'].includes(d.status)) flow += r('ยังไม่ได้จ่ายเงิน', d.batch ? `อยู่ในใบเสนอ ${esc(d.batch)}` : '', '', 'mut');
  (d.ext || []).forEach((e, i) => { const eb = B[e.paid && e.paid.batch]; flow += r(`ต่อทริป ครั้งที่ ${i + 1}${eb ? ` · ใบเสนอ ${esc(eb.no)} · ${ceoOf(eb)}` : ''} · ${e.paid ? (e.paid.src === 'PC' ? 'จ่ายเงินสำรองจ่าย' : 'โอนแล้ว') : 'รอจ่าย'}`, e.paid ? thDate(e.paid.date) : '', fmt(e.amount)); });
  // 4. ผลเคลียร์
  let clr = '';
  if (a && !d.tripCancelled) {
    if (d.type === 'ADV') clr = (a.receipts || []).map((x) => r(esc(x.desc), esc(x.cat || ''), fmt(x.amount))).join('') + r('ใช้จริง', '', fmt(a.total), 'tot');
    else clr = r(p.car === 'ev' ? 'ค่าชาร์จจริง' : 'ค่าน้ำมันจริง', fuelNote(a, p), fmt(a.fuel)) + r('เบี้ยเลี้ยง', `${a.people} คน × ${a.days} วัน`, fmt(a.allowance))
      + (a.hotel || a.nights ? r('ที่พักจริง', `${a.nights} คืน`, fmt(a.hotel)) : '') + (a.extras || []).map((e) => r(esc(e.desc), '', fmt(e.counted))).join('')
      + (a.adds || []).filter((e) => e.ok).map((e) => r(`${esc(e.desc)}`, 'ซื้อเพิ่มระหว่างทาง', fmt(e.amount))).join('') + r('ใช้จริง', '', fmt(a.total), 'tot');
    const df = d.diff || 0, done = d.status === 'closed';
    clr += `<div class="rres ${df < 0 ? 'g' : df > 0 ? 'b' : ''}"><span>${df < 0 ? `ผู้รับเงินคืนบริษัท · ${done ? 'รับแล้ว' : 'รอคืน'}` : df > 0 ? `บริษัทจ่ายเพิ่ม · ${done ? 'จ่ายแล้ว' : 'รอจ่าย'}` : 'พอดี'}${done && d.closedAt ? ` ${thDate(String(d.closedAt).slice(0, 10))}` : ''}</span><b class="num">${fmt(Math.abs(df))}</b></div>`;
  } else if (d.status === 'clearSub' && d.clearSub) clr = r('ส่งเคลียร์แล้ว · รอ admin ตรวจ', tTime(d.clearSub.at), fmt(d.clearSub.total || 0), 'mut');
  else if (trv || d.type === 'ADV') clr = `<div class="rpend">รอเคลียร์${trv ? 'หลังจบทริป' : 'ด้วยใบเสร็จ'}</div>`;
  // ตรา
  const ceoBox = isPcDirect(d) ? '' : `<div class="sign"><b>ผู้อนุมัติ (CEO)</b>${payB ? ceoStamp(payB) : '<span class="rstamp m">ยังไม่ผ่าน CEO</span>'}</div>`;
  const payBox = `<div class="sign"><b>ผู้โอน / ผู้จ่าย</b>${pay ? `<span class="rstamp ${pay.src === 'PC' || d.paidFrom === 'PC' ? 'p' : 'b'}">✓ ${pay.src === 'PC' || d.paidFrom === 'PC' ? 'admin จ่ายเงินสด' : 'COO โอนแล้ว'}<br>${thDate(pay.date)}${(d.ext || []).some((e) => e.paid) ? `<br>+ ต่อทริป ${(d.ext || []).filter((e) => e.paid).length} ครั้ง` : ''}</span>` : '<span class="rstamp m">ยังไม่ได้จ่าย</span>'}</div>`;
  const maker = (ap && ap.byName) || d.createdByName || '';
  const page = `<div class="a4 rpt drpt">${a4Head('บริษัท ซีทูเทค จำกัด', '99/3 หมู่ 9 ต.วังไก่เถื่อน อ.หันคา จ.ชัยนาท 17130', `<b>รายงาน${trv ? 'ใบเบิกค่าเดินทาง' : 'ใบ' + esc(TYPE_LABEL[d.type] || '')}</b>เลขที่ ${esc(d.no)}<br>${esc(st)}`)}
    <h4 class="rh">1. ข้อมูล${trv ? 'ทริป' : 'ใบ'}</h4>${info}
    <div class="r2"><div><h4 class="rh">2. รายการที่ขอเบิก</h4>${req}</div><div><h4 class="rh">4. ผลเคลียร์</h4>${clr || '<div class="rpend">ไม่ต้องเคลียร์</div>'}</div></div>
    <h4 class="rh">3. การอนุมัติและการจ่าย</h4>${flow || '<div class="rpend">—</div>'}
    <h4 class="rh">5. ประวัติ</h4><div class="rhist">${tl.map((t) => `${tTime(t.at)} ${esc(t.text)}${t.byName ? ` (${esc(t.byName)})` : ''}`).join(' · ')}</div>
    <div class="signs ${ceoBox ? 'three' : ''} rstamps"><div class="sign"><b>ผู้จัดทำ (admin)</b><div class="ln">( ${esc(maker)} )</div><small>วันที่ ......../......../........</small></div>${ceoBox}${payBox}</div>
    <div class="pfoot"><span>พิมพ์จาก C2-Pay · ${tTime(new Date().toISOString())}</span><span>${esc(d.no)}</span></div></div>`;
  showPrint(d.no, 'รายงานรายใบ · A4', page);
}
function drawOther(d) {
  const lead = d.staffId === ST.me.id;
  const act = actionsOther(d, lead) + (isCust() && ST.trialMode ? `<div style="border-top:1px dashed var(--line);padding-top:10px"><button class="btn block" style="color:var(--bad);border-color:var(--bad)" data-act="delAsk">${ms('delete_forever')}ลบใบนี้ (โหมดทดลอง)</button><div id="delBox"></div></div>` : '');
  const kv = [d.type === 'EXP' ? ['จ่ายให้', esc(d.payee || '—')] : [d.type === 'RMB' ? 'ทีมงานที่สำรองจ่าย' : 'ผู้รับเงิน', esc(d.staffName)], d.customer ? ['ลูกค้า', esc(d.customer)] : null, d.cat ? ['หมวด', esc(d.cat)] : null, ['วันที่', dt(d.go)], ['จ่ายโดย', d.paidFrom ? SRC_LABEL[d.paidFrom] : d.status === 'pending' ? 'รอจ่ายคืน' : '—'], ['บันทึกโดย', esc(d.createdByName || '')]].filter(Boolean);
  const items = d.type === 'ADV' ? `<div class="card"><h3>${ms('list_alt')}รายการที่ขอ</h3><div class="lines">${d.items.map((i) => `<div><span>${esc(i.desc)}</span><b>${fmt(i.amount)}</b></div>`).join('')}<div class="tot"><span>ยอดเงินทดรอง</span><b>${fmt(d.requested)}</b></div></div></div>` : `<div class="card"><div class="lines"><div class="tot" style="border:0;margin:0;padding:0"><span>ยอดเงิน</span><b>${fmt(d.requested)}</b></div></div>${d.type === 'EXP' ? '' : d.file ? `<div style="margin-top:10px">${fileBtn(d.file, 'ใบเสร็จ')}</div>` : ''}</div>${d.type === 'EXP' ? expFilesCard(d) : ''}`;
  const vbtn = voucherBtn(d);
  const actual = d.type === 'ADV' && d.actual ? `${vbtn}<div class="card"><h3>${ms('fact_check')}ผลเคลียร์ (${d.actual.receipts.length} ใบเสร็จ)</h3><div class="lines">${d.actual.receipts.map((r) => `<div><span>${esc(r.desc)}<br><span class="f">${esc(r.cat)}${r.why ? ` · ไม่มีใบเสร็จ: ${esc(r.why)}` : ''}</span></span><span style="display:flex;gap:6px;align-items:center">${r.file ? fileBtn(r.file, 'ดู') : ''}<b>${fmt(r.amount)}</b></span></div>`).join('')}<div class="tot"><span>ใช้จริง</span><b>${fmt(d.actual.total)}</b></div></div>
      <div class="diffbox ${d.diff < 0 ? 'refund' : d.diff > 0 ? 'topup' : 'even'}" style="margin-top:10px"><span>${d.diff < 0 ? 'ทีมงานคืนเงิน' : d.diff > 0 ? 'บริษัทจ่ายเพิ่ม' : 'พอดี'}</span><b>${fmt(Math.abs(d.diff))} บาท</b></div></div>` : '';
  const pay = d.payment ? `<div class="lines" style="margin-top:6px"><div><span>โอนเมื่อ ${dt(d.payment.date)} · ${esc(d.payment.bank)}</span>${fileBtn(d.payment.slip, 'สลิป')}</div></div>` : '';
  openDrawer(`<div class="dh"><div><div style="display:flex;gap:8px;align-items:center">${tpill(d.type)}${statusPill(d)}</div><h2 class="num">${d.no}</h2></div><button class="btn sm ghost x" data-act="closeDrawer" aria-label="ปิด">${ms('close')}</button></div>
    <div class="db">${d.batch ? `<div class="banner info">${ms('approval')}<span>อยู่ในใบเสนอ CEO <b class="num">${esc(d.batch)}</b> · ${BSTAGE_PILL[d.batchStage] || 'รอขั้นตอนโอน'}</span></div>` : ''}${preClearCard(d)}${tripBanners(d)}${d.ceoNote && !d.batch && ['approve', 'topup'].includes(d.status) ? `<div class="banner warn">${ms('edit_note')}<span>CEO: <b>${esc(d.ceoNote)}</b> · กลับมารอเข้าใบเสนอใหม่</span></div>` : ''}
      ${d.rejectNote && d.status === 'rejected' ? `<div class="banner bad">${ms('block')}<span>${d.cancelled ? 'ยกเลิก' : 'ไม่อนุมัติ'}: <b>${esc(d.rejectNote)}</b></span></div>` : ''}
      ${d.advCancelled && d.status !== 'rejected' ? `<div class="banner bad">${ms('block')}<span><b>ยกเลิกเงินทดรอง</b> · ${esc(d.advCancelled.note)} · ${esc(d.advCancelled.byName)} ${dtTime(d.advCancelled.at)}${d.status === 'refund' ? `<br><b>${esc(d.staffName)} ต้องคืนเงิน ${fmt(d.advCancelled.paid)} บาท</b>` : ' · คืนเงินแล้ว'}</span></div>` : ''}
      <div class="card"><span class="kind">${TYPE_LABEL[d.type]}</span><b style="font-size:16px;display:block;margin-top:6px">${esc(d.title)}</b><dl class="kv" style="margin-top:8px">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${pay}${pcRptBtn(d) ? `<div style="margin-top:10px;display:flex;flex-direction:column;gap:8px">${recDocBtn(d)}${pcRptBtn(d)}</div>` : ''}</div>
      ${items}${actual}
      <div class="card"><h3>${ms('history')}ความเคลื่อนไหว</h3><ul class="tl">${d.timeline.map((t) => `<li>${esc(t.text)}${t.amt != null ? ` · <b class="num">${fmt(t.amt)}</b>` : ''}<small>${dtTime(t.at)} · ${esc(t.byName)}</small></li>`).join('')}</ul></div>
    </div>${act ? `<div class="df">${act}</div>` : ''}`);
}
/** รอบ 24: แก้ไข / ยกเลิกเงินทดรอง (admin) · ยังไม่จ่าย = แก้ได้ทุกช่อง · จ่ายแล้ว = ยอดรวมต้องเท่าเดิม */
const advEditable = (d) => isAdmin() && d.type === 'ADV' && !d.cancelled && ['approve', 'open'].includes(d.status);
function advEditForm(d) {
  const f = (ST.advForm && ST.advForm.no === d.no) ? ST.advForm : (ST.advForm = { no: d.no, title: d.title, customer: d.customer || '', date: d.go, staffId: d.staffId, items: (d.items || []).map((i) => ({ ...i })), note: '' });
  const paid = d.status === 'open', canStaff = !paid && !d.batch, tot = f.items.reduce((t, i) => t + (Number(i.amount) || 0), 0);
  const ppl = (ST.trv.people || []);
  return `<div class="tform" id="advEdit"><b>แก้ไขเงินทดรอง ${esc(d.no)}</b>
    ${paid ? `<div class="banner info" style="margin:0">${ms('info')}<span>จ่ายเงินไปแล้ว ${fmt(d.requested)} บาท · แก้เรื่อง ลูกค้า วันที่ และรายการได้ แต่<b>ยอดรวมต้องเท่าเดิม</b> · ถ้ายอดผิด ให้ยกเลิกแล้วสร้างใหม่ หรือเคลียร์ตามใช้จริง</span></div>` : d.batch ? `<div class="banner warn" style="margin:0">${ms('print')}<span>อยู่ในใบเสนอ ${esc(d.batch)} · แก้ยอดได้ถ้ายังรอ CEO (ต้องพิมพ์ใบเสนอใหม่) · เปลี่ยนผู้รับเงินไม่ได้</span></div>` : ''}
    <div class="field"><label for="ae-t">เรื่องที่เบิก</label><input class="inp" id="ae-t" data-ae="title" value="${esc(f.title)}"></div>
    <div class="fgrid"><div class="field"><label for="ae-c">ลูกค้า (ถ้ามี)</label><input class="inp" id="ae-c" data-ae="customer" value="${esc(f.customer)}"></div><div class="field"><label for="ae-d">วันที่</label><input class="inp" type="date" id="ae-d" data-ae="date" value="${esc(f.date)}"></div></div>
    ${canStaff ? `<div class="field"><label for="ae-s">ทีมงานที่รับเงิน</label><select class="sel" id="ae-s" data-ae="staffId">${ppl.map((p) => `<option value="${esc(p.id)}" ${p.id === f.staffId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>รายการ</label><div class="items">${f.items.map((it, i) => `<div class="irow two"><input class="inp" id="ae-i-${i}" data-aei="${i}:desc" value="${esc(it.desc)}" placeholder="รายการ"><input class="inp num" type="number" inputmode="decimal" id="ae-a-${i}" data-aei="${i}:amount" value="${esc(it.amount)}" placeholder="บาท"><button class="xbtn" data-act="aeDel" data-v="${i}" aria-label="ลบรายการ" ${f.items.length < 2 ? 'disabled' : ''}>${ms('close', 'style="font-size:18px"')}</button></div>`).join('')}
      <button class="btn sm" style="align-self:flex-start" data-act="aeAdd">${ms('add')}เพิ่มรายการ</button></div></div>
    <p class="formula" style="margin:0" id="aeTot">รวม <b class="num">${fmt(tot)}</b> บาท${paid && Math.abs(tot - d.requested) > 0.004 ? ` · <span style="color:var(--bad)">ต้องเท่ากับ ${fmt(d.requested)}</span>` : ''}</p>
    <div class="field"><label for="ae-n">เหตุผลที่แก้ (ถ้ามี)</label><input class="inp" id="ae-n" data-ae="note" value="${esc(f.note)}" placeholder="เช่น ลงชื่อรายการผิด"></div>
    <div style="display:flex;gap:8px"><button class="btn pri" style="flex:1" data-act="aeSave">${ms('save')}บันทึกการแก้ไข</button><button class="btn" data-act="aeClose">ยกเลิก</button></div></div>`;
}
function advCancelForm(d) {
  const paid = d.status === 'open';
  return `<div class="tform" id="advCancel"><b class="tbad">ยกเลิกเงินทดรอง ${esc(d.no)}</b>
    ${paid ? `<div class="banner warn" style="margin:0">${ms('undo')}<span>จ่ายเงินไปแล้ว · ใบจะเป็น <b>"รอคืนเงิน"</b> ${esc(d.staffName)} ต้องคืน <b class="num">${fmt(d.requested)}</b> บาท แล้ว admin กด "รับเงินคืนแล้ว" (เงินสดเข้าเงินสำรองจ่าย)</span></div>`
      : d.batch ? `<div class="banner warn" style="margin:0">${ms('info')}<span>อยู่ในใบเสนอ <b class="num">${esc(d.batch)}</b> · ระบบจะถอดใบนี้ออก (ถ้าโอนไปแล้วถอดไม่ได้)</span></div>` : `<p class="formula" style="margin:0">ยังไม่ได้จ่ายเงิน · ใบจะปิดเป็น "ยกเลิก"</p>`}
    <div class="field"><label for="ac-n">เหตุผล (บังคับ)</label><input class="inp" id="ac-n" placeholder="เช่น ลงผิดคน / ไม่ได้ใช้เงินแล้ว"></div>
    <div style="display:flex;gap:8px"><button class="btn danger" style="flex:1" data-act="acCancelGo">${ms('block')}ยืนยันยกเลิก</button><button class="btn" data-act="aeClose">ไม่ยกเลิก</button></div></div>`;
}
const advTools = (d) => !advEditable(d) ? '' : ST.advMode === 'edit' && ST.advNo === d.no ? advEditForm(d) : ST.advMode === 'cancel' && ST.advNo === d.no ? advCancelForm(d)
  : `<div style="display:flex;gap:8px"><button class="btn" style="flex:1" data-act="aeOpen">${ms('edit')}แก้ไข</button><button class="btn tcancel" style="flex:1" data-act="acCancelAsk">${ms('block')}ยกเลิกใบนี้</button></div>`;
function actionsOther(d, lead) {
  const pc = ST.trv.pcBalance, pp = (ST.trv.people || []).find((x) => x.id === d.staffId) || {};
  if (isAdmin() && d.type === 'ADV' && advEditable(d)) { // รอบ 24
    if (d.status === 'open') return `<button class="btn pri block" data-act="openAdv" data-v="${d.no}">${ms('fact_check')}เคลียร์ด้วยใบเสร็จ</button>${advTools(d)}`;
    return `${preClearBtn(d)}<button class="btn pri block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน</button>${tripTools(d)}${advTools(d)}`;
  }
  if (isAdmin()) {
    if (d.status === 'pending') return `<div class="srcpick"><label><input type="radio" name="rsrc" value="PC" ${pc >= d.requested || !pp.hasBank ? 'checked' : ''}> จ่ายเงินสำรองจ่าย<br><small style="color:var(--sub)">เหลือ ${fmt(pc)} · จ่ายทันที ไม่ผ่าน CEO</small></label><label><input type="radio" name="rsrc" value="BANK" ${pc >= d.requested || !pp.hasBank ? '' : 'checked'} ${pp.hasBank ? '' : 'disabled'}> โอนคืน<br><small style="color:var(--sub)">${pp.hasBank ? 'เข้ารายการรอโอน' : 'ยังไม่มีบัญชี'}</small></label></div>
      <button class="btn pri block" data-act="rmbPay">${ms('payments')}จ่ายคืน ${fmt(d.requested)} บาท</button><button class="btn block" data-act="decideAsk" data-v="cancel">${ms('block')}ยกเลิกใบนี้</button><div id="noteBox"></div>`;
    if (d.status === 'approve' && (d.type || 'TRV') === 'TRV') return `${preClearBtn(d)}<button class="btn ${preClearBtn(d).includes('openPreClr') ? '' : 'pri'} block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน</button>${tripTools(d)}`;
    if (d.status === 'approve') return `${preClearBtn(d)}<button class="btn ${preClearBtn(d).includes('openPreClr') ? '' : 'pri'} block" data-act="go" data-v="payq">${ms('approval')}ไปที่ขออนุมัติโอน</button>${tripTools(d)}${d.batch ? '' : `<button class="btn block" data-act="decideAsk" data-v="cancel">${ms('block')}ยกเลิกใบนี้</button><div id="noteBox"></div>`}`;
    if (d.type === 'ADV' && d.status === 'open') return `<button class="btn pri block" data-act="openAdv" data-v="${d.no}">${ms('fact_check')}เคลียร์ด้วยใบเสร็จ</button>`;
    if (d.status === 'refund' || d.status === 'topup') return actionsFor(d, lead);
    return '';
  }
  if (!lead) return '';
  const t = { pending: 'รอ admin จ่ายคืน', approve: 'อนุมัติแล้ว รอโอนเข้าบัญชี', open: 'ใช้จ่ายแล้วส่งใบเสร็จให้ admin เคลียร์', refund: `นำเงินคืน ${fmt(-d.diff)} บาทให้ admin`, topup: `จะได้รับเงินเพิ่ม ${fmt(d.diff)} บาท`, closed: 'ใบนี้ปิดแล้ว', rejected: 'ใบนี้ถูกยกเลิก' }[d.status];
  return t ? `<p class="formula" style="margin:0">${t}</p>` : '';
}

// ---------- เคลียร์เงินทดรอง ----------
function vAdv() {
  const d = doc(ST.advNo); if (!d || d.type !== 'ADV' || d.status !== 'open' || !isAdmin()) { ST.view = 'clear'; return vClearList(); }
  const k = ST.ac || (ST.ac = { receipts: d.items.map((i) => ({ desc: i.desc, cat: cats()[0], amount: '', file: null, noRcpt: false, why: '' })), src: 'PC' });
  return `<div style="display:flex;gap:8px;align-items:center;margin-bottom:12px;flex-wrap:wrap"><button class="btn sm ghost" data-act="go" data-v="clear">${ms('arrow_back')}เคลียร์เงิน</button>${tpill('ADV')}<b class="num">${d.no}</b><span style="color:var(--sub)">${esc(d.staffName)} · ${esc(d.title)} · ${dt(d.go)}</span></div>
    <div class="grid g2 cgrid"><div class="csecs">${csec(1, 'list_alt', 'รายการที่ขอไว้', `${d.items.length} รายการ`, 'aq', d.requested, `<div class="lines">${d.items.map((x) => `<div><span>${esc(x.desc)}</span><b>${fmt(x.amount)}</b></div>`).join('')}</div>`)}
    ${csec(2, 'receipt_long', 'ใบเสร็จที่ใช้จริง', 'แนบรูปทุกใบ หรือติ๊กไม่มีใบเสร็จพร้อมเหตุผล', 'ac', k.receipts.reduce((t, r) => t + (Number(r.amount) || 0), 0), `<div class="items">${k.receipts.map((r, i) => `<div class="crow open"><div class="crh" style="cursor:default"><span class="cri">${i + 1}</span><span class="crs">ใบเสร็จที่ ${i + 1}</span><span class="crt">${rcTag(r, 'ใบเสร็จ')}</span><span></span></div><div class="crb"><div class="exrow clr">
        <div class="irow"><input class="inp" id="ac-d-${i}" data-ac="${i}:desc" placeholder="รายการ" value="${esc(r.desc)}"><select class="sel cat" id="ac-c-${i}" data-ac="${i}:cat" aria-label="หมวด">${opts(cats(), r.cat)}</select><input class="inp num" type="number" inputmode="decimal" id="ac-a-${i}" data-ac="${i}:amount" placeholder="บาท" value="${esc(r.amount)}"><button class="xbtn" data-act="acDel" data-v="${i}" aria-label="ลบใบเสร็จ" ${k.receipts.length < 2 ? 'disabled' : ''}>${ms('close', 'style="font-size:18px"')}</button></div>
        ${r.file ? `<span class="hint">${ms('check_circle', 'style="font-size:15px;vertical-align:-3px;color:var(--good)"')} แนบแล้ว ${fileBtn(r.file, 'ดู')}</span>` : `${r.noRcpt ? '' : `<div class="field"><input class="inp" type="file" id="ac-f-${i}" data-acf="${i}" accept="image/*,application/pdf" style="padding-top:6px" aria-label="รูปใบเสร็จ ${i + 1}"></div>`}<label class="ckl"><input type="checkbox" data-acn="${i}" ${r.noRcpt ? 'checked' : ''}> ไม่มีใบเสร็จ</label>${r.noRcpt ? `<div class="field"><input class="inp" id="ac-w-${i}" data-ac="${i}:why" value="${esc(r.why)}" placeholder="เหตุผลที่ไม่มีใบเสร็จ *"></div>` : ''}`}</div></div></div>`).join('')}
      <button class="btn sm cadd" data-act="acAdd">${ms('add')}เพิ่มใบเสร็จ</button></div>`)}</div>
    <div class="card calc"><div id="acCalc">${advCalcHtml(d, k)}</div><button class="btn pri block" style="margin-top:12px" data-act="acSave">${ms('task_alt')}ยืนยันผลเคลียร์</button></div></div>`;
}
function advCalcHtml(d, k) {
  const total = k.receipts.reduce((t, r) => t + (Number(r.amount) || 0), 0), diff = Math.round((total - d.requested) * 100) / 100;
  return `<h3>${ms('summarize')}สรุปยอดเคลียร์</h3><div class="lines"><div><span>เงินทดรองที่จ่ายไป</span><b>${fmt(d.requested)}</b></div><div><span>ใบเสร็จรวม ${k.receipts.length} ใบ</span><b>${fmt(total)}</b></div></div>
    <div class="diffbox ${diff < 0 ? 'refund' : diff > 0 ? 'topup' : 'even'}" style="margin:12px 0"><span>${diff < 0 ? 'ทีมงานต้องคืนเงิน' : diff > 0 ? 'บริษัทต้องจ่ายเพิ่ม' : 'พอดี ปิดใบได้ทันที'}</span><b>${fmt(Math.abs(diff))} บาท</b></div>
    ${diff > 0 ? `<div class="srcpick"><label><input type="radio" name="asrc" value="PC" ${k.src === 'PC' ? 'checked' : ''}> จ่ายส่วนต่างเงินสำรองจ่าย<br><small style="color:var(--sub)">เหลือ ${fmt(ST.trv.pcBalance)}</small></label><label><input type="radio" name="asrc" value="BANK" ${k.src === 'BANK' ? 'checked' : ''}> โอนส่วนต่าง</label></div>` : ''}`;
}
async function acSave(b) {
  const d = doc(ST.advNo), k = ST.ac, chk = [];
  k.receipts.forEach((r, i) => { chk.push([`#ac-d-${i}`, `รายการใบที่ ${i + 1}`], [`#ac-a-${i}`, `ยอดใบที่ ${i + 1}`, vMoney]); if (!r.file) chk.push(r.noRcpt ? [`#ac-w-${i}`, `เหตุผลไม่มีใบเสร็จ ใบที่ ${i + 1}`] : [`#ac-f-${i}`, `รูปใบเสร็จ ใบที่ ${i + 1}`, () => 'แนบรูป หรือติ๊ก "ไม่มีใบเสร็จ"']); });
  if (!need(chk)) return;
  await busy(b, async () => {
    const res = await api('advClear', { no: d.no, receipts: k.receipts.map((r) => ({ desc: r.desc, cat: r.cat, amount: r.amount, file: r.file, why: r.noRcpt ? r.why : '' })), src: k.src });
    ST.ac = null; await reloadTrv(); ST.view = 'clear'; ST.pc = null; ST.ledger = null; render(); drawDoc(d.no);
    toast(res.note || ({ closed: `${d.no} ปิดใบแล้ว`, refund: `${d.no} รอรับเงินคืน`, topup: `${d.no} รอจ่ายส่วนต่าง · เข้ารายการรอเข้าใบเสนอ CEO` }[res.status] || 'เคลียร์แล้ว'));
  });
}

// ---------- สมุดค่าใช้จ่าย ----------
const monKey = (s) => String(s || '').slice(0, 7);
const monTH = (k) => { const [y, m] = k.split('-').map(Number); return `${MON[m - 1]} ${y + 543}`; };
function ledgerRows() {
  const L = ST.ledger || [], F = ST.lf || (ST.lf = { mon: monKey(todayTH()), cat: 'all', src: 'all' });
  return L.filter((e) => (F.mon === 'all' || monKey(e.date) === F.mon) && (F.cat === 'all' || e.cat === F.cat) && (F.src === 'all' || e.src === F.src));
}
function vLedger() {
  if (!ST.ledger) { api('ledger').then((r) => { ST.ledger = r.list; render(); }).catch((e) => { fail(e); ST.ledger = []; render(); }); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const F = ST.lf || (ST.lf = { mon: monKey(todayTH()), cat: 'all', src: 'all' });
  const mons = [...new Set([monKey(todayTH()), ...ST.ledger.map((e) => monKey(e.date))])].sort().reverse();
  const list = ledgerRows(), tot = list.reduce((t, e) => t + e.amount, 0);
  const by = {}; list.forEach((e) => { by[e.cat] = (by[e.cat] || 0) + e.amount; }); const byC = Object.entries(by).sort((a, b) => b[1] - a[1]);
  const refPill = (r) => r ? `${tpill(r.slice(0, 3))} <span class="num">${esc(r)}</span>` : '—';
  return `<div class="toolbar"><select class="sel" id="lf-mon" aria-label="เดือน">${opts([...mons.map((m) => [m, monTH(m)]), ['all', 'ทุกเดือน']], F.mon)}</select>
    <select class="sel" id="lf-cat" aria-label="หมวด">${opts([['all', 'ทุกหมวด'], ...[...new Set([...cats(), ...ST.ledger.map((e) => e.cat)])]], F.cat)}</select>
    <select class="sel" id="lf-src" aria-label="ที่มาเงิน">${opts([['all', 'ทุกที่มาเงิน'], ['PC', 'เงินสำรองจ่าย'], ['BANK', 'โอนจากบัญชี']], F.src)}</select>
    <span class="sp"></span><button class="btn" data-act="ledgerXlsx" ${list.length ? '' : 'disabled'}>${ms('download')}ส่งออก Excel</button></div>
    ${byC.length ? `<div class="card" style="margin-bottom:12px"><h3>${ms('category')}ตามหมวด<span class="r">รวม <b class="num">${fmt(tot)}</b> บาท</span></h3><div class="hbars">${byC.map(([k, v]) => `<div class="hbar"><span>${esc(k)}</span><span class="tr"><i style="width:${(v / byC[0][1] * 100).toFixed(1)}%"></i></span><span class="v">${fmt(v)}</span></div>`).join('')}</div></div>` : ''}
    <div class="tablewrap cards-on-mobile"><table><thead><tr><th>วันที่</th><th>เลขที่</th><th>หมวด</th><th>รายการ</th><th>อ้างอิงใบ</th><th>ที่มาเงิน</th><th class="r">ยอด</th></tr></thead><tbody>
      ${list.map((e) => `<tr ${e.ref && doc(e.ref) ? `class="click" data-act="openDoc" data-v="${esc(e.ref)}"` : ''}><td>${dt(e.date)}</td><td class="num">${esc(e.no)}</td><td>${esc(e.cat)}</td><td>${esc(e.desc)}</td><td>${refPill(e.ref)}</td><td>${SRC_LABEL[e.src] || '—'}</td><td class="r num">${fmt(e.amount)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">ไม่มีรายการในตัวกรองนี้</td></tr>'}
    </tbody><tfoot><tr><td colspan="6">รวม ${list.length} รายการ</td><td class="r num">${fmt(tot)}</td></tr></tfoot></table></div>
    <div class="clist">${list.map((e) => `<div class="ccard" ${e.ref && doc(e.ref) ? `role="button" data-act="openDoc" data-v="${esc(e.ref)}"` : ''}><div class="row"><b style="font-weight:600;min-width:0">${esc(e.desc)}</b><span class="sp amt">${fmt(e.amount)}</span></div><div class="row"><small>${dt(e.date)} · ${esc(e.cat)} · ${SRC_LABEL[e.src] || ''}</small>${e.ref ? `<span class="sp">${tpill(e.ref.slice(0, 3))}</span>` : ''}</div></div>`).join('') || '<div class="card empty">ไม่มีรายการในตัวกรองนี้</div>'}<div class="ccard" style="background:var(--soft)"><div class="row"><b>รวม ${list.length} รายการ</b><span class="sp amt">${fmt(tot)}</span></div></div></div>
    <p class="formula" style="margin-top:10px">ลงสมุดอัตโนมัติเมื่อปิดใบ (TRV / ADV หลังเคลียร์) · เมื่อจ่ายเบิกคืน (RMB) · เมื่อจ่ายค่าใช้จ่ายบริษัท (EXP)</p>`;
}
async function loadExcelJS() { if (!window.ExcelJS) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js'); return window.ExcelJS; }
async function saveWb(wb, name) { const buf = await wb.xlsx.writeBuffer(); saveBlob(name, new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); }
async function ledgerXlsx() {
  const EX = await loadExcelJS(), F = ST.lf, rows = ledgerRows();
  const period = F.mon === 'all' ? 'ทุกเดือน' : monTH(F.mon);
  const filters = `${F.mon === 'all' ? 'ทุกเดือน' : `เดือน ${monTH(F.mon)}`} · ${F.cat === 'all' ? 'ทุกหมวด' : `หมวด ${F.cat}`} · ${F.src === 'all' ? 'ทุกที่มาเงิน' : SRC_LABEL[F.src]}`;
  await saveWb(buildLedgerWb(EX, { period, filters, by: ST.me.name, rows }), `C2-Pay-Ledger-${F.mon === 'all' ? 'all' : F.mon}.xlsx`);
}

// ---------- เงินสำรองจ่าย (เต็ม) ----------
function vPc() {
  if (!ST.pc) { api('pcList').then((r) => { ST.pc = r; render(); }).catch((e) => { fail(e); ST.pc = { list: [], balance: 0, lowAlert: 0 }; render(); }); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const P = ST.pc, low = P.balance < P.lowAlert;
  const asc = [...P.list].sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.no).localeCompare(String(b.no)));
  let run = 0; const rows = asc.map((e) => { run += e.kind === 'in' ? e.amount : -e.amount; return { ...e, after: Math.round(run * 100) / 100 }; }).reverse();
  const lastTopI = asc.map((e) => !!e.topup).lastIndexOf(true), lastTop = lastTopI >= 0 ? asc[lastTopI] : null;
  const since = asc.slice(lastTopI + 1).filter((e) => !e.topup), used = Math.round(since.reduce((t, e) => t + (e.kind === 'out' ? e.amount : -e.amount), 0) * 100) / 100;
  const F = ST.pcForm || '';
  const forms = !isAdmin() ? '' : F === 'count' ? `<div class="inline-form"><div class="field"><label for="pc-count">เงินที่นับได้จริง (บาท)</label><input class="inp num" type="number" inputmode="decimal" id="pc-count" placeholder="${fmt(P.balance)}"></div><div class="field"><label for="pc-cnote">เหตุผล (ถ้ายอดไม่ตรง)</label><input class="inp" id="pc-cnote" placeholder="เช่น ทอนเงินผิด"></div><span id="countRes" style="font-size:13px;color:var(--sub);flex:1;min-width:150px">ใส่ยอดที่นับได้ ระบบบอกส่วนต่างให้</span><button class="btn pri" data-act="pcCount">${ms('check')}บันทึกตรวจนับ</button><button class="btn ghost" data-act="pcForm" data-v="">ปิด</button></div>`
    : F === 'topup' ? `<div class="inline-form"><div class="field"><label for="pc-amt">จำนวนเงิน (บาท)</label><input class="inp num" type="number" inputmode="decimal" id="pc-amt" value="${used > 0 ? used : ''}"></div><div class="field"><label for="pc-note">หมายเหตุ</label><input class="inp" id="pc-note" value="${used > 0 ? 'เบิกชดเชยเงินสำรองจ่าย' : ''}" placeholder="เช่น ยอดยกมา / เติมกองทุน"></div><button class="btn pri" data-act="pcTopup">${ms('add')}บันทึกเติมเงิน</button><button class="btn ghost" data-act="pcForm" data-v="">ปิด</button></div>`
    : F === 'rep' ? `<div class="inline-form" style="display:block"><b style="display:block;margin-bottom:8px">ใช้ไปตั้งแต่เติมครั้งก่อน${lastTop ? ` (${dt(lastTop.date)})` : ''}</b><div class="lines">${since.map((e) => `<div><span>${dt(e.date)} · ${esc(e.note)}${e.ref ? ` <span class="f num">${esc(e.ref)}</span>` : ''}</span><b>${e.kind === 'in' ? '−' : ''}${fmt(e.amount)}</b></div>`).join('') || '<div class="empty">ยังไม่มีรายจ่าย</div>'}<div class="tot"><span>รวมที่ควรเบิกชดเชย (จ่ายออก − รับคืน)</span><b>${fmt(used)}</b></div></div>
        <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">${P.pcr ? '' : `<button class="btn pri" data-act="pcrRequest" ${used > 0 ? '' : 'disabled'}>${ms('approval')}ส่งเบิกชดเชยเข้าใบเสนอ CEO (${fmt(used)})</button>`}<button class="btn" data-act="pcForm" data-v="topup" ${used > 0 ? '' : 'disabled'}>${ms('add')}บันทึกเติมเงินเอง</button><button class="btn ghost" data-act="pcForm" data-v="">ปิด</button></div><p class="formula" style="margin:8px 0 0">ส่งเข้าใบเสนอ CEO → โอนเข้าบัญชีเงินสำรองจ่าย → ระบบเติมเงินสำรองจ่ายให้อัตโนมัติเมื่อแนบสลิป</p></div>` : '';
  const ref = (r) => r ? (doc(r) ? `<span class="num">${esc(r)}</span>` : `<span class="num" style="color:var(--sub)">${esc(r)}</span>`) : '—';
  return `<div class="card"><div class="pchero"><div><div style="color:var(--sub);font-size:13px">คงเหลือในกองทุน</div><div class="big" style="${low ? 'color:var(--bad)' : ''}">${fmt(P.balance)} <span style="font-size:15px;color:var(--sub);font-weight:600">บาท</span></div>
      <div style="font-size:13px;color:var(--sub)">ใช้ไปตั้งแต่เติมครั้งก่อน${lastTop ? ` (${dt(lastTop.date)})` : ''} <b class="num" style="color:var(--ink)">${fmt(used)}</b> บาท</div>
      <div style="font-size:12.5px;margin-top:6px;color:${low ? 'var(--bad)' : 'var(--sub)'};font-weight:${low ? 600 : 400}">${low ? `ต่ำกว่า ${fmt(P.lowAlert)} บาท · ควรเติม` : `เตือนเมื่อคงเหลือต่ำกว่า ${fmt(P.lowAlert)} บาท`}</div>
      ${P.pcr ? `<div class="banner info" style="margin-top:8px">${ms('approval')}<span>เบิกชดเชย <b class="num">${fmt(P.pcr.amount)}</b> บาท ${P.pcr.batch ? `อยู่ในใบเสนอ <b class="num">${esc(P.pcr.batch)}</b>` : 'รอเข้าใบเสนอ CEO'}</span>${isAdmin() && !P.pcr.batch ? `<button class="btn sm" data-act="pcrCancel" style="margin-left:auto">ยกเลิกคำขอ</button>` : ''}</div>` : ''}</div>
      ${isAdmin() ? `<div class="pcacts"><button class="btn ${low ? 'pri' : ''}" data-act="pcForm" data-v="rep">${ms('request_page')}ยอดที่ควรเบิกชดเชย</button><button class="btn" data-act="pcForm" data-v="count">${ms('calculate')}ตรวจนับเงิน</button><button class="btn" data-act="pcForm" data-v="topup">${ms('add')}เติมเงิน</button></div>` : ''}</div>${forms}</div>
    <h3 style="font-size:15px;margin:20px 0 10px">รายการเข้า-ออก</h3>
    <div class="tablewrap cards-on-mobile"><table><thead><tr><th>วันที่</th><th>เลขที่</th><th>รายการ</th><th>อ้างอิง</th><th class="r">เข้า</th><th class="r">ออก</th><th class="r">คงเหลือ</th></tr></thead><tbody>
      ${rows.map((e) => `<tr ${e.ref && doc(e.ref) ? `class="click" data-act="openDoc" data-v="${esc(e.ref)}"` : ''}><td>${dt(e.date)}</td><td class="num">${esc(e.no)}</td><td>${esc(e.note)}${e.adjust ? ' <span class="pill p-pending">ปรับยอดตรวจนับ</span>' : ''}<br><small style="color:var(--sub)">${esc(e.byName || '')}</small></td><td>${ref(e.ref)}</td><td class="r num in">${e.kind === 'in' ? fmt(e.amount) : ''}</td><td class="r num out">${e.kind === 'out' ? fmt(e.amount) : ''}</td><td class="r num">${fmt(e.after)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">ยังไม่มีรายการ</td></tr>'}
    </tbody></table></div>
    <div class="clist">${rows.map((e) => `<div class="ccard"><div class="row"><span style="min-width:0">${esc(e.note)}<br><small>${dt(e.date)}${e.ref ? ' · ' + esc(e.ref) : ''}</small></span><span class="sp" style="text-align:right"><b class="num ${e.kind}">${e.kind === 'in' ? '+' : '−'}${fmt(e.amount)}</b><br><small class="num">เหลือ ${fmt(e.after)}</small></span></div></div>`).join('') || '<div class="card empty">ยังไม่มีรายการ</div>'}</div>`;
}

// ===== ส่งออก Excel แบบจัดรูปแบบ (ExcelJS) · ใช้ได้ทั้งในเบราว์เซอร์และ Node =====
const XC = { G: 'FF3F654D', G2: 'FF63816F', T: 'FFE4ECE7', Z: 'FFF4F7F5', L: 'FFD2DCD8', INK: 'FF201E1D', SUB: 'FF5F6C65', GOLD: 'FFC9A23F', W: 'FFFFFFFF' };
const XF = 'Tahoma';
const xFill = (c) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
const xLine = (c = XC.L, s = 'thin') => ({ style: s, color: { argb: c } });
const NUM = '#,##0.00;[Red]-#,##0.00', NUM0 = '#,##0', PCT = '0.0%';
function xSheet(wb, name, cols, opt = {}) {
  const ws = wb.addWorksheet(name, { views: [{ showGridLines: false }], properties: { defaultRowHeight: 20, tabColor: { argb: opt.tab || XC.G } },
    pageSetup: { paperSize: 9, orientation: opt.landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: .4, right: .4, top: .5, bottom: .5, header: .25, footer: .25 } },
    headerFooter: { oddFooter: `&L&8C2-Pay · ${name}&R&8หน้า &P / &N` } });
  ws.columns = cols.map((c) => ({ width: c.w || 14 }));
  return ws;
}
/** หัวกระดาษ 4 แถว: ชื่อรายงาน · บริษัท · ช่วง/วันที่พิมพ์ · แถบสี */
function xHead(ws, title, sub, meta, span) {
  ws.mergeCells(1, 1, 1, span); ws.mergeCells(2, 1, 2, span); ws.mergeCells(3, 1, 3, span);
  const a = ws.getCell(1, 1); a.value = title; a.font = { name: XF, size: 16, bold: true, color: { argb: XC.G } }; ws.getRow(1).height = 28;
  const b = ws.getCell(2, 1); b.value = sub; b.font = { name: XF, size: 10, color: { argb: XC.SUB } };
  const c = ws.getCell(3, 1); c.value = meta; c.font = { name: XF, size: 9, color: { argb: XC.SUB }, italic: true };
  for (let i = 1; i <= span; i++) ws.getCell(4, i).fill = xFill(XC.G); ws.getRow(4).height = 4;
  return 6;
}
function xSection(ws, r, text, span) {
  ws.mergeCells(r, 1, r, span); const c = ws.getCell(r, 1); c.value = text; c.font = { name: XF, size: 11.5, bold: true, color: { argb: XC.G } };
  c.border = { bottom: xLine(XC.G, 'medium') }; ws.getRow(r).height = 22; return r + 1;
}
/** ตาราง: หัวสีเขียว แถวสลับสี ขอบบาง แถวรวม (สูตร SUM) */
function xTable(ws, r, cols, rows, opt = {}) {
  const h = ws.getRow(r); cols.forEach((c, i) => { const x = h.getCell(i + 1); x.value = c.h; x.font = { name: XF, size: 10, bold: true, color: { argb: XC.W } }; x.fill = xFill(XC.G);
    x.alignment = { vertical: 'middle', horizontal: c.num || c.pct ? 'right' : 'left', wrapText: true }; x.border = { top: xLine(XC.G), bottom: xLine(XC.G), left: xLine(XC.G), right: xLine(XC.G) }; });
  h.height = 24; const r0 = r + 1;
  rows.forEach((row, k) => { const R = ws.getRow(r0 + k); cols.forEach((c, i) => { const x = R.getCell(i + 1); const v = typeof c.v === 'function' ? c.v(row, r0 + k) : row[c.k];
    x.value = v == null ? '' : v; x.font = { name: XF, size: 10, color: { argb: XC.INK }, ...(c.font || {}) };
    if (c.num) x.numFmt = c.int ? NUM0 : NUM; if (c.pct) x.numFmt = PCT; if (c.date) x.numFmt = '[$-1070000]dd/mm/yyyy';
    x.alignment = { vertical: 'top', horizontal: c.num || c.pct ? 'right' : c.center ? 'center' : 'left', wrapText: !!c.wrap };
    x.border = { bottom: xLine(), left: xLine(), right: xLine() }; if (k % 2) x.fill = xFill(XC.Z); }); });
  const rN = r0 + rows.length - 1;
  if (opt.total && rows.length) {
    const T = ws.getRow(rN + 1); cols.forEach((c, i) => { const x = T.getCell(i + 1); const L = colL(i + 1);
      x.value = i === 0 ? (opt.totalLabel || `รวม ${rows.length} รายการ`) : c.sum ? { formula: `SUM(${L}${r0}:${L}${rN})` } : c.pctOf ? { formula: `SUM(${L}${r0}:${L}${rN})` } : '';
      x.font = { name: XF, size: 10.5, bold: true, color: { argb: XC.INK } }; x.fill = xFill(XC.T); if (c.num) x.numFmt = c.int ? NUM0 : NUM; if (c.pctOf) x.numFmt = PCT;
      x.alignment = { horizontal: c.num || c.pctOf ? 'right' : 'left' }; x.border = { top: xLine(XC.G, 'medium'), bottom: xLine(XC.G, 'medium') }; });
    T.height = 22;
  }
  if (opt.bar && rows.length) { const L = colL(opt.bar); ws.addConditionalFormatting({ ref: `${L}${r0}:${L}${rN}`, rules: [{ type: 'dataBar', minLength: 0, maxLength: 100, gradient: false, cfvo: [{ type: 'num', value: 0 }, { type: 'max' }], color: { argb: 'FF9DB8A9' } }] }); }
  if (opt.filter && rows.length) ws.autoFilter = { from: { row: r, column: 1 }, to: { row: rN, column: cols.length } };
  if (opt.freeze) ws.views = [{ state: 'frozen', ySplit: r, showGridLines: false }];
  if (opt.printTitle) ws.pageSetup.printTitlesRow = `${r}:${r}`;
  return { r0, rN, next: rN + (opt.total ? 3 : 2) };
}
const colL = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
/** การ์ดตัวเลขสรุป: 2 คอลัมน์ต่อการ์ด */
function xKpis(ws, r, items) {
  items.forEach((it, i) => { const c0 = 1 + i * 2; ws.mergeCells(r, c0, r, c0 + 1); ws.mergeCells(r + 1, c0, r + 1, c0 + 1); ws.mergeCells(r + 2, c0, r + 2, c0 + 1);
    const a = ws.getCell(r, c0), b = ws.getCell(r + 1, c0), m = ws.getCell(r + 2, c0);
    a.value = it.l; a.font = { name: XF, size: 9, color: { argb: XC.SUB } };
    b.value = it.v; b.font = { name: XF, size: 18, bold: true, color: { argb: it.tone || XC.G } }; b.numFmt = it.int ? NUM0 : '#,##0';
    m.value = it.m || ''; m.font = { name: XF, size: 8.5, color: { argb: XC.SUB } };
    [a, b, m].forEach((x, k) => { x.fill = xFill(XC.Z); x.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
      x.border = { left: xLine(XC.G, 'thick'), top: k === 0 ? xLine() : undefined, bottom: k === 2 ? xLine() : undefined, right: xLine() }; }); });
  ws.getRow(r).height = 18; ws.getRow(r + 1).height = 30; ws.getRow(r + 2).height = 16;
  return r + 4;
}
const thaiNow = () => { const d = new Date(); const M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']; return `${d.getDate()} ${M[d.getMonth()]} ${d.getFullYear() + 543} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const toDate = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const CO = 'บริษัท ซีทูเทค จำกัด · 99/3 หมู่ 9 ต.วังไก่เถื่อน อ.หันคา จ.ชัยนาท 17130';

/** รายงาน: D = { period, by, total, kpis[], byCat[[k,v]], byType[[k,v]], byStaff[{name,n,trips,days,amt}], byCust[[k,{n,amt}]], trend[[label,v]]|null, rows[{date,no,cat,desc,ref,src,amount}] } */
function buildReportWb(ExcelJS, D) {
  const wb = new ExcelJS.Workbook(); wb.creator = 'C2-Pay'; wb.created = new Date();
  const meta = `ช่วง ${D.period} · พิมพ์เมื่อ ${thaiNow()}${D.by ? ` โดย ${D.by}` : ''} · ข้อมูลจากสมุดค่าใช้จ่าย (ลงเมื่อปิดใบ/จ่ายแล้ว)`;
  // สรุป
  let ws = xSheet(wb, 'สรุป', [{ w: 16 }, { w: 14 }, { w: 16 }, { w: 14 }, { w: 16 }, { w: 14 }, { w: 16 }, { w: 14 }]);
  let r = xHead(ws, `C2-Pay · รายงานค่าใช้จ่าย ${D.period}`, CO, meta, 8);
  r = xKpis(ws, r, D.kpis);
  r = xSection(ws, r, 'ค่าใช้จ่ายตามหมวด', 8);
  const tot = D.total || 1;
  ws.mergeCells; // (ตารางหมวดใช้คอลัมน์ A–D)
  let t = xTable(ws, r, [{ h: 'หมวด', k: 0 }, { h: 'ยอด (บาท)', k: 1, num: 1, sum: 1 }, { h: 'สัดส่วน', v: (x, rr) => ({ formula: `B${rr}/${D.total || 1}` }), pct: 1, pctOf: 1 }, { h: '', v: () => '' }], D.byCat, { total: 1, totalLabel: 'รวมทั้งหมด', bar: 2 });
  r = xSection(ws, t.next, 'ตามประเภทใบ', 8);
  t = xTable(ws, r, [{ h: 'ประเภท', k: 0 }, { h: 'ยอด (บาท)', k: 1, num: 1, sum: 1 }, { h: 'สัดส่วน', v: (x, rr) => ({ formula: `B${rr}/${D.total || 1}` }), pct: 1, pctOf: 1 }], D.byType, { total: 1, totalLabel: 'รวม', bar: 2 });
  if (D.trend) { r = xSection(ws, t.next, 'รายเดือน', 8); t = xTable(ws, r, [{ h: 'เดือน', k: 0 }, { h: 'ยอด (บาท)', k: 1, num: 1, sum: 1 }], D.trend, { total: 1, totalLabel: 'รวมทั้งปี', bar: 2 }); }
  ws.getColumn(1).width = 22;
  // ทีมงาน
  ws = xSheet(wb, 'ตามทีมงาน', [{ w: 28 }, { w: 10 }, { w: 10 }, { w: 14 }, { w: 16 }, { w: 22 }]);
  r = xHead(ws, 'ค่าใช้จ่ายตามทีมงาน', CO, meta, 6);
  xTable(ws, r, [{ h: 'ทีมงาน', k: 'name' }, { h: 'ใบ', k: 'n', num: 1, int: 1, sum: 1 }, { h: 'ทริป', k: 'trips', num: 1, int: 1, sum: 1 }, { h: 'วันเดินทาง', k: 'days', num: 1, int: 1, sum: 1 }, { h: 'ค่าใช้จ่าย (บาท)', k: 'amt', num: 1, sum: 1 }, { h: '', v: () => '' }], D.byStaff, { total: 1, bar: 5, printTitle: 1 });
  // ลูกค้า
  ws = xSheet(wb, 'ตามลูกค้า', [{ w: 34 }, { w: 10 }, { w: 16 }, { w: 22 }]);
  r = xHead(ws, 'ค่าใช้จ่ายตามลูกค้า / สถานที่', CO, `${meta} · ทริปหลายที่หารเท่ากันตามจำนวนสถานที่`, 4);
  xTable(ws, r, [{ h: 'ลูกค้า / สถานที่', k: 0 }, { h: 'ครั้ง', v: (x) => x[1].n, num: 1, int: 1, sum: 1 }, { h: 'ค่าใช้จ่าย (บาท)', v: (x) => Math.round(x[1].amt * 100) / 100, num: 1, sum: 1 }], D.byCust, { total: 1, bar: 3, printTitle: 1 });
  // รถ
  if (D.byVeh) {
    ws = xSheet(wb, 'ตามรถ', [{ w: 26 }, { w: 22 }, { w: 10 }, { w: 12 }, { w: 18 }]);
    r = xHead(ws, 'ทริปและระยะทางตามรถ', CO, `${meta} · นับทริปที่อนุมัติแล้วตามวันไป · ค่าน้ำมัน/ชาร์จ = ตามจริงถ้าเคลียร์แล้ว`, 5);
    xTable(ws, r, [{ h: 'รถ (ทะเบียน)', k: 'label' }, { h: 'รุ่น / หมายเหตุ', k: 'name' }, { h: 'ทริป', k: 'trips', num: 1, int: 1, sum: 1 }, { h: 'กม.', k: 'km', num: 1, int: 1, sum: 1 }, { h: 'ค่าน้ำมัน/ชาร์จ (บาท)', k: 'amt', num: 1, sum: 1 }], D.byVeh, { total: 1, bar: 4, printTitle: 1 });
  }
  // รายการ
  ws = xSheet(wb, 'รายการ', [{ w: 13 }, { w: 15 }, { w: 18 }, { w: 46 }, { w: 15 }, { w: 14 }, { w: 15 }], { landscape: 1, tab: XC.G2 });
  r = xHead(ws, `รายการค่าใช้จ่าย ${D.period}`, CO, meta, 7);
  xTable(ws, r, [{ h: 'วันที่', v: (e) => toDate(e.date), date: 1 }, { h: 'เลขที่', k: 'no' }, { h: 'หมวด', k: 'cat' }, { h: 'รายการ', k: 'desc', wrap: 1 }, { h: 'อ้างอิงใบ', k: 'ref' }, { h: 'ที่มาเงิน', v: (e) => e.src === 'BANK' ? 'โอนจากบัญชี' : 'เงินสำรองจ่าย' }, { h: 'ยอด (บาท)', k: 'amount', num: 1, sum: 1 }], D.rows, { total: 1, filter: 1, freeze: 1, printTitle: 1 });
  return wb;
}
/** สมุดค่าใช้จ่าย: L = { period, filters, by, rows } */
function buildLedgerWb(ExcelJS, L) {
  const wb = new ExcelJS.Workbook(); wb.creator = 'C2-Pay'; wb.created = new Date();
  const meta = `${L.filters} · พิมพ์เมื่อ ${thaiNow()}${L.by ? ` โดย ${L.by}` : ''}`;
  let ws = xSheet(wb, 'สมุดค่าใช้จ่าย', [{ w: 13 }, { w: 15 }, { w: 18 }, { w: 46 }, { w: 15 }, { w: 14 }, { w: 15 }], { landscape: 1 });
  let r = xHead(ws, `สมุดค่าใช้จ่าย ${L.period}`, CO, meta, 7);
  xTable(ws, r, [{ h: 'วันที่', v: (e) => toDate(e.date), date: 1 }, { h: 'เลขที่', k: 'no' }, { h: 'หมวด', k: 'cat' }, { h: 'รายการ', k: 'desc', wrap: 1 }, { h: 'อ้างอิงใบ', k: 'ref' }, { h: 'ที่มาเงิน', v: (e) => e.src === 'BANK' ? 'โอนจากบัญชี' : 'เงินสำรองจ่าย' }, { h: 'ยอด (บาท)', k: 'amount', num: 1, sum: 1 }], L.rows, { total: 1, filter: 1, freeze: 1, printTitle: 1 });
  const by = {}; L.rows.forEach((e) => { by[e.cat] = (by[e.cat] || 0) + e.amount; }); const tot = L.rows.reduce((t, e) => t + e.amount, 0) || 1;
  ws = xSheet(wb, 'สรุปตามหมวด', [{ w: 26 }, { w: 16 }, { w: 12 }, { w: 24 }]);
  r = xHead(ws, `สรุปตามหมวด ${L.period}`, CO, meta, 4);
  xTable(ws, r, [{ h: 'หมวด', k: 0 }, { h: 'ยอด (บาท)', k: 1, num: 1, sum: 1 }, { h: 'สัดส่วน', v: (x, rr) => ({ formula: `B${rr}/${tot}` }), pct: 1, pctOf: 1 }], Object.entries(by).sort((a, b) => b[1] - a[1]), { total: 1, totalLabel: 'รวมทั้งหมด', bar: 2 });
  return wb;
}

// ---------- ใบสำคัญหลังเคลียร์ (RV / PV / CL) ----------
const MONTH_F = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const dFull = (s) => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${d} ${MONTH_F[m - 1]} ${y + 543}`; };
const dRangeF = (a, b) => { if (!b || a === b) return dFull(a); const [ya, ma, da] = a.split('-').map(Number), [yb, mb, db] = b.split('-').map(Number); return ya === yb && ma === mb ? `${da}–${db} ${MONTH_F[mb - 1]} ${yb + 543}` : `${dFull(a)} – ${dFull(b)}`; };
const fmt2 = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function voucherPrint(no) {
  const r = await api('voucherNo', { no }); await reloadTrv(); const d = doc(no); if (!d) return;
  const kind = r.vkind, vno = r.vno, st = set(), co = ST.settings.settings || {};
  const adv = d.requested, used = d.actual.total, amt = Math.abs(d.diff || 0);
  const date = (d.settle && (d.settle.date || (d.settle.at || '').slice(0, 10))) || (d.closedAt || d.clearedAt || '').slice(0, 10) || todayTH();
  const batch = (d.payment && d.payment.batch) || (d.settle && d.settle.batch) || '';
  const refs = [d.no, batch].filter(Boolean).join(' · ');
  const trv = (d.type || 'TRV') === 'TRV';
  const trip = trv ? `เดินทางปฏิบัติงาน ${esc(d.title)} (${d.stops.map(esc).join(', ')})` : `ใช้เงินทดรอง ${esc(d.title)}`;
  const range = trv ? `ระหว่างวันที่ ${dRangeF(d.go, d.back)}` : `วันที่ ${dFull(d.go)}`;
  const extAmt = (d.ext || []).reduce((t, e) => t + (e.amount || 0), 0), extNote = extAmt ? ` (รวมต่อทริป ${fmt(extAmt)} บาท)` : '';
  const ck = (on) => `<span class="vbox">${on ? '✓' : ''}</span>`;
  const how = d.settle ? d.settle.how || d.settle.src || (d.settle.bank ? 'BANK' : '') : '';
  const T = {
    RV: { title: 'ใบรับเงิน', en: 'Receipt Voucher', who: 'ได้รับเงินจาก (Payer)', by: 'รับโดย (Received By)', purpose: `รับเงินคืนเงินเบิกคงเหลือ จากการ${trip} ${range} (อ้างอิง ${refs})`,
      lines: [`ยอดเงินเบิกล่วงหน้า เป็นเงิน ${fmt(adv)} บาท${extNote}`, `หัก ยอดใช้จ่ายจริงตามใบเสร็จ เป็นเงิน ${fmt(used)} บาท`, `ยอดเงินคงเหลือส่งคืนบริษัท เป็นเงิน ${fmt(amt)} บาท`],
      total: 'รวมรับเงินทั้งสิ้น (Total Amount Received)', signL: 'ผู้จ่ายเงิน', signR: 'ผู้รับเงิน',
      opts: `<span class="vopt">${ck(how === 'PC')} เงินสด (เข้าเงินสำรองจ่าย)</span><span class="vopt">${ck(how === 'BANK')} โอนเข้าบัญชีบริษัท${co.bankName ? ` ธนาคาร${esc(co.bankName)}` : ''}<span class="vacc">เลขที่บัญชี <u>${esc(co.accCo || '........................')}</u></span></span>` },
    PV: { title: 'ใบสำคัญจ่าย', en: 'Payment Voucher', who: 'จ่ายให้ (Payee)', by: 'จ่ายโดย (Paid By)', purpose: `จ่ายเงินส่วนต่างที่ใช้จริงเกินยอดเบิก จากการ${trip} ${range} (อ้างอิง ${refs})`,
      lines: [`ยอดใช้จ่ายจริงตามใบเสร็จ เป็นเงิน ${fmt(used)} บาท`, `หัก ยอดเงินเบิกล่วงหน้า เป็นเงิน ${fmt(adv)} บาท${extNote}`, `ยอดที่บริษัทจ่ายเพิ่มให้ผู้เบิก เป็นเงิน ${fmt(amt)} บาท`],
      total: 'รวมจ่ายเงินทั้งสิ้น (Total Amount Paid)', signL: 'ผู้จ่ายเงิน', signR: 'ผู้รับเงิน',
      opts: `<span class="vopt">${ck(how === 'PC')} เงินสด (เงินสำรองจ่าย)</span><span class="vopt">${ck(how !== 'PC' && !!how)} โอนเข้าบัญชีผู้รับเงิน<span class="vacc">${esc((d.settle && d.settle.bank) || '........................')}${batch ? ` · ${esc(batch)}` : ''}</span></span>` },
    CL: { title: 'ใบสรุปการเคลียร์เงิน', en: 'Clearing Summary', who: 'ผู้เคลียร์เงิน', by: '', purpose: `สรุปการเคลียร์เงินเบิก จากการ${trip} ${range} (อ้างอิง ${refs})`,
      lines: [`ยอดเงินเบิกล่วงหน้า เป็นเงิน ${fmt(adv)} บาท${extNote}`, `หัก ยอดใช้จ่ายจริงตามใบเสร็จ เป็นเงิน ${fmt(used)} บาท`, 'ยอดคงเหลือ 0 บาท (พอดี ไม่มีรับ/จ่ายเพิ่ม)'],
      total: 'ยอดคงเหลือสุทธิ', signL: 'ผู้เคลียร์เงิน', signR: 'ผู้ตรวจสอบ', opts: '' } }[kind];
  const dot = (v) => `<span class="vfill">${v}</span>`;
  const sign = (role) => `<div class="vsign"><div><span>ลงชื่อ</span><span class="vfill"></span><span>${role}</span></div><div><span>วันที่</span><span class="vfill"></span></div></div>`;
  const a = d.actual, ln = (k, v) => `<div class="ln2"><span>${k}</span><b>${fmt(v)}</b></div>`;
  const att = trv ? ln((d.plan.car === 'ev' ? 'ค่าชาร์จรถไฟฟ้าตามจริง' : d.plan.car === 'none' ? 'ค่าน้ำมัน/ค่าชาร์จที่จ่ายจริง' : 'ค่าน้ำมันตามจริง') + (fuelNote(a, d.plan) ? ` (${fuelNote(a, d.plan)})` : ''), a.fuel) + ln(`ค่าเบี้ยเลี้ยง ${a.people} คน × ${a.days} วัน × ${fmt(st.allowance)}`, a.allowance) + ln(`ค่าที่พัก ${a.nights} คืน`, a.hotel)
      + (a.hotelExcess > 0 ? `<div class="ln2"><span>ส่วนเกินที่พัก ${fmt(a.hotelExcess)} ${a.hotelExApproved ? '(admin อนุมัติ)' : '(ไม่อนุมัติ · ไม่รวม)'}</span><b></b></div>` : '')
      + (a.extras || []).map((e, i) => ln(`ค่าใช้จ่ายอื่น ${i + 1}. ${esc(e.desc)} (${esc(e.cat)})${e.why ? ' · ไม่มีใบเสร็จ: ' + esc(e.why) : ''}`, e.counted)).join('')
      + (a.adds || []).map((e, i) => e.ok ? ln(`ซื้อเพิ่มระหว่างทาง ${i + 1}. ${esc(e.desc)} (${esc(e.cat)})${e.why ? ' · ไม่มีใบเสร็จ: ' + esc(e.why) : ''}`, e.amount) : `<div class="ln2"><span>ซื้อเพิ่มระหว่างทาง ${i + 1}. ${esc(e.desc)} ${fmt(e.amount)} (ไม่อนุมัติ · ไม่รวม)</span><b></b></div>`).join('')
    : (a.receipts || []).map((x) => ln(`${esc(x.desc)} (${esc(x.cat)})${x.why ? ' · ไม่มีใบเสร็จ: ' + esc(x.why) : ''}`, x.amount)).join('');
  const head = (t) => a4Head('บริษัท ซีทูเทค จำกัด', '99/3 หมู่ 9 ต.วังไก่เถื่อน อ.หันคา จ.ชัยนาท 17130', `<b>${t}</b>เลขที่ ${vno}<br>วันที่ ${thDate(date)}`);
  const p1 = `<div class="a4 vch">${head(`${T.title}<small>(${T.en})</small>`)}
    <div class="vrow"><span class="vk">${T.who}</span>${dot(esc(d.staffName))}<span class="vk">วันที่ (Date)</span>${dot(thDate(date))}</div>
    ${T.by ? `<div class="vrow vtop"><span class="vk">${T.by}</span><div class="vopts">${T.opts}</div></div>` : ''}
    <div class="vrow vtop"><span class="vk">วัตถุประสงค์</span><span class="vp">${T.purpose}</span></div>
    <table class="vt"><thead><tr><th style="width:52px">ลำดับ</th><th>รายการ/รายละเอียด</th><th style="width:140px">เอกสารอ้างอิง</th><th style="width:110px" class="r">จำนวนเงิน</th></tr></thead>
      <tbody><tr><td class="c">1</td><td>${{ RV: 'รับคืนเงินเบิกคงเหลือ', PV: 'จ่ายเพิ่มส่วนต่างค่าใช้จ่าย', CL: 'เคลียร์เงินเบิก' }[kind]} - ${trv ? `ค่าเดินทางปฏิบัติงาน ${esc(d.title)}` : `เงินทดรอง ${esc(d.title)}`} ${range}</td><td class="c">${refs.replace(' · ', '<br>')}</td><td class="r num">${fmt(amt)}.-</td></tr>
      ${T.lines.map((l) => `<tr class="vsub"><td></td><td colspan="3">- ${l}</td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="3" class="r"><b>${T.total}</b></td><td class="r num"><b>${fmt2(amt)}</b></td></tr></tfoot></table>
    <div class="words">(${amt ? bahtText(amt) : 'ศูนย์บาทถ้วน'})</div>
    <div class="vsigns">${sign(T.signL)}${sign(T.signR)}</div>
    <div class="pfoot"><span>พิมพ์จากระบบ C2-Pay · ${d.no}</span><span>หน้า 1/2</span></div></div>`;
  const p2 = `<div class="a4">${head('รายละเอียดค่าใช้จ่ายจริง')}<div class="item"><h4>${d.no} · ${esc(d.title)}<span>${fmt(used)} บาท</span></h4>${trv ? `<div class="jobh"><span><span class="k">ชื่องาน :</span> <b>${esc(d.title)}</b></span><span><span class="k">ระหว่างวันที่</span> <b>${dRangeF(d.go, d.back)}</b></span></div>` : ''}${att}<div class="xtot"><span>รวมใช้จริง</span><b>${fmt(used)} บาท</b></div><div class="xwords">(${bahtText(used)})</div></div><div class="pfoot" style="margin-top:auto"><span>${vno} · เอกสารแนบ</span><span>หน้า 2/2</span></div></div>`;
  let pv = $('#printv'); if (!pv) { pv = document.createElement('div'); pv.id = 'printv'; pv.className = 'printv'; document.body.appendChild(pv); }
  pv.innerHTML = `<div class="pbar"><b>${vno}</b><small>${T.title} · A4 2 หน้า</small><span style="margin-left:auto;display:flex;gap:8px"><button class="btn pri sm" data-act="doPrint">${ms('print')}พิมพ์ / บันทึก PDF</button><button class="btn sm" data-act="closePrint">${ms('close')}ปิด</button></span></div><div class="pages">${p1}${p2}</div>`;
  pv.classList.add('on'); fitPrint(); drawDoc(no);
}

// ---------- รายงาน ----------
function vReport() {
  if (!ST.trv) return needTrv();
  if (!ST.ledger) { api('ledger').then((r) => { ST.ledger = r.list; render(); }).catch((e) => { fail(e); ST.ledger = []; render(); }); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const R = rptData(), F = ST.rf;
  const years = [...new Set([todayTH().slice(0, 4), ...ST.ledger.map((e) => String(e.date).slice(0, 4))])].sort().reverse();
  const mons = [...new Set([monKey(todayTH()), ...ST.ledger.map((e) => monKey(e.date))])].sort().reverse();
  const hb = (arr) => arr.length ? `<div class="hbars">${arr.map(([k, v]) => `<div class="hbar"><span>${esc(k)}</span><span class="tr"><i style="width:${(v / arr[0][1] * 100).toFixed(1)}%"></i></span><span class="v">${fmt(v)}</span></div>`).join('')}</div>` : '<div class="empty">ไม่มีข้อมูล</div>';
  const kpi = (l, v, m) => `<div class="card kpi"><span class="lab">${l}</span><span class="val">${v}</span><span class="meta">${m}</span></div>`;
  const trend = R.trend ? `<div class="card" style="margin-top:14px"><h3>${ms('bar_chart')}รายเดือน ปี ${Number(F.y) + 543}</h3><div class="mbars">${R.trend.map(([m, v]) => `<div class="mb"><span class="bv">${v ? fmt(v) : ''}</span><i style="height:${R.tmax ? Math.max(2, v / R.tmax * 100) : 2}%"></i><span>${MON[m]}</span></div>`).join('')}</div></div>` : '';
  return `<div class="toolbar"><div class="seg" role="tablist">${[['m', 'รายเดือน'], ['y', 'รายปี']].map(([k, l]) => `<button class="${F.p === k ? 'on' : ''}" data-act="rfP" data-v="${k}">${l}</button>`).join('')}</div>
    ${F.p === 'm' ? `<select class="sel" id="rf-m" aria-label="เดือน">${opts(mons.map((m) => [m, monTH(m)]), F.m)}</select>` : `<select class="sel" id="rf-y" aria-label="ปี">${opts(years.map((y) => [y, `ปี ${Number(y) + 543}`]), F.y)}</select>`}
    <span class="sp"></span><button class="btn" data-act="rptXlsx">${ms('download')}ส่งออก Excel</button></div>
    <div class="grid kpis">${kpi('ค่าใช้จ่ายรวม', fmt(R.total), `${R.rows.length} รายการในสมุด`)}${kpi('ค่าเดินทาง (TRV)', fmt(R.byType.TRV || 0), `${R.trips} ทริป · ${fmt(R.km)} กม.`)}${kpi('จ่ายจากเงินสำรองจ่าย', fmt(R.bySrc.PC || 0), `โอน ${fmt(R.bySrc.BANK || 0)}`)}${kpi('ใบที่ยังไม่ปิด', R.openN, R.openAmt ? `ยอดเบิกค้าง ${fmt(R.openAmt)}` : 'ไม่มีค้าง')}</div>
    ${trend}
    <div class="grid g2e" style="margin-top:14px;align-items:start">
      <div class="card"><h3>${ms('category')}ตามหมวด<span class="r">รวม ${fmt(R.total)} บาท</span></h3>${hb(R.byCat)}</div>
      <div class="card"><h3>${ms('receipt_long')}ตามประเภทใบ</h3>${hb(Object.entries(R.byType).filter(([, v]) => v).map(([k, v]) => [`${k} · ${TYPE_LABEL[k] || 'อื่นๆ'}`, v]).sort((a, b) => b[1] - a[1]))}</div>
      <div class="tablewrap"><table><thead><tr><th>ทีมงาน</th><th class="r">ใบ</th><th class="r">ทริป</th><th class="r">วันเดินทาง</th><th class="r">ค่าใช้จ่าย</th></tr></thead><tbody>${R.byStaff.map((o) => `<tr><td>${esc(o.name)}</td><td class="r num">${o.n}</td><td class="r num">${o.trips}</td><td class="r num">${o.days}</td><td class="r num">${fmt(o.amt)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">ไม่มีข้อมูล</td></tr>'}</tbody></table></div>
      <div class="tablewrap"><table><thead><tr><th>รถ (ทะเบียน)</th><th class="r">ทริป</th><th class="r">กม.</th><th class="r">ค่าน้ำมัน/ชาร์จ</th></tr></thead><tbody>${R.byVeh.map((o) => `<tr><td>${esc(o.label)}${o.name ? `<br><small style="color:var(--sub)">${esc(o.name)}</small>` : ''}</td><td class="r num">${o.trips}</td><td class="r num">${fmt(Math.round(o.km))}</td><td class="r num">${fmt(o.amt)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">ไม่มีข้อมูล</td></tr>'}</tbody></table></div>
      <div class="tablewrap"><table><thead><tr><th>ลูกค้า / สถานที่</th><th class="r">ครั้ง</th><th class="r">ค่าใช้จ่าย</th></tr></thead><tbody>${R.byCust.map(([k, o]) => `<tr><td>${esc(k)}</td><td class="r num">${o.n}</td><td class="r num">${fmt(o.amt)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">ไม่มีข้อมูล</td></tr>'}</tbody></table></div>
    </div>
    <p class="formula" style="margin-top:10px">ตัวเลขมาจากสมุดค่าใช้จ่าย (ลงเมื่อปิดใบ/จ่ายแล้ว) · ค่าใช้จ่ายต่อลูกค้า: ทริปที่ไปหลายที่หารเท่ากันตามจำนวนสถานที่ · ใบที่ยังไม่ปิดยังไม่นับในยอด</p>`;
}
function rptData() {
  const F = ST.rf || (ST.rf = { p: 'm', m: monKey(todayTH()), y: todayTH().slice(0, 4) });
  const inP = (date) => F.p === 'm' ? monKey(date) === F.m : String(date).slice(0, 4) === F.y;
  const rows = (ST.ledger || []).filter((e) => inP(e.date)); const total = rows.reduce((t, e) => t + e.amount, 0);
  const sum = (key) => { const o = {}; rows.forEach((e) => { const k = key(e); o[k] = (o[k] || 0) + e.amount; }); return o; };
  const docs = {}; ST.trv.list.forEach((d) => { docs[d.no] = d; });
  const byCat = Object.entries(sum((e) => e.cat)).sort((a, b) => b[1] - a[1]);
  const byType = sum((e) => (docs[e.ref] && (docs[e.ref].type || 'TRV')) || (e.ref ? e.ref.slice(0, 3) : 'EXP'));
  const bySrc = sum((e) => e.src || 'PC');
  const st = {}, cu = {};
  rows.forEach((e) => { const d = docs[e.ref]; if (!d) return;
    if (d.type !== 'EXP') { const o = st[d.staffId] || (st[d.staffId] = { name: d.staffName, n: new Set(), trips: new Set(), days: 0, amt: 0 }); o.amt += e.amount; o.n.add(d.no); if ((d.type || 'TRV') === 'TRV' && !o.trips.has(d.no)) { o.trips.add(d.no); o.days += dayDiff(d.go, d.back) + 1; } }
    const places = (d.type || 'TRV') === 'TRV' ? d.stops : d.customer ? [d.customer] : [];
    places.forEach((p) => { const o = cu[p] || (cu[p] = { n: new Set(), amt: 0 }); o.amt += e.amount / places.length; o.n.add(d.no); }); });
  const byStaff = Object.values(st).map((o) => ({ ...o, n: o.n.size, trips: o.trips.size })).sort((a, b) => b.amt - a.amt);
  const byCust = Object.entries(cu).map(([k, o]) => [k, { n: o.n.size, amt: o.amt }]).sort((a, b) => b[1].amt - a[1].amt).slice(0, 20);
  const tripDocs = ST.trv.list.filter((d) => (d.type || 'TRV') === 'TRV' && d.status === 'closed' && inP(d.back));
  const km = tripDocs.reduce((t, d) => t + ((d.plan && d.plan.km) || 0), 0);
  const openD = ST.trv.list.filter((d) => !['closed', 'rejected'].includes(d.status) && inP(d.go));
  let trend = null, tmax = 0;
  if (F.p === 'y') { const m = Array(12).fill(0); (ST.ledger || []).forEach((e) => { if (String(e.date).slice(0, 4) === F.y) m[Number(String(e.date).slice(5, 7)) - 1] += e.amount; }); trend = m.map((v, i) => [i, v]); tmax = Math.max(...m); }
  const vm = {};
  ST.trv.list.filter((d) => (d.type || 'TRV') === 'TRV' && !d.cancelled && ['approve', 'open', 'clearSub', 'refund', 'topup', 'closed'].includes(d.status) && inP(d.go)).forEach((d) => {
    const v = d.plan.veh, key = !v ? '~' : v.mode === 'none' ? '~none' : `${v.plate} ${v.prov || ''}`.trim();
    const o = vm[key] || (vm[key] = { label: !v ? 'ไม่ระบุทะเบียน (ใบเก่า)' : v.mode === 'none' ? 'ไม่ได้ใช้รถของเรา' : key, name: v && v.mode !== 'none' ? (v.name || (v.mode === 'own' ? 'รถอื่น/รถส่วนตัว' : '')) : '', trips: 0, km: 0, amt: 0 });
    o.trips++; o.km += d.plan.km || 0; o.amt += d.status === 'closed' && d.actual ? d.actual.fuel || 0 : d.plan.fuel || 0; });
  const byVeh = Object.values(vm).sort((a, b) => b.km - a.km);
  return { rows, total, byCat, byType, bySrc, byStaff, byCust, byVeh, trips: tripDocs.length, km, openN: openD.length, openAmt: openD.reduce((t, d) => t + (d.requested || 0), 0), trend, tmax };
}
async function rptXlsx() {
  const EX = await loadExcelJS(), R = rptData(), F = ST.rf;
  const period = F.p === 'm' ? monTH(F.m) : `ปี ${Number(F.y) + 543}`;
  const D = { period, by: ST.me.name, total: R.total, rows: R.rows,
    kpis: [{ l: 'ค่าใช้จ่ายรวม', v: R.total, m: `${R.rows.length} รายการในสมุด` }, { l: 'ค่าเดินทาง (TRV)', v: R.byType.TRV || 0, m: `${R.trips} ทริป · ${fmt(R.km)} กม.` }, { l: 'จ่ายจากเงินสำรองจ่าย', v: R.bySrc.PC || 0, m: `โอน ${fmt(R.bySrc.BANK || 0)}` }, { l: 'ใบที่ยังไม่ปิด', v: R.openN, int: 1, m: R.openAmt ? `ยอดเบิกค้าง ${fmt(R.openAmt)}` : 'ไม่มีค้าง', tone: R.openN ? 'FFB83A30' : undefined }],
    byCat: R.byCat, byType: Object.entries(R.byType).filter(([, v]) => v).map(([k, v]) => [`${k} · ${TYPE_LABEL[k] || 'อื่นๆ'}`, v]).sort((a, b) => b[1] - a[1]),
    byStaff: R.byStaff.map((o) => ({ ...o, amt: Math.round(o.amt * 100) / 100 })), byCust: R.byCust, byVeh: R.byVeh.map((o) => ({ ...o, km: Math.round(o.km), amt: Math.round(o.amt * 100) / 100 })), trend: R.trend ? R.trend.map(([m, v]) => [MON[m], v]) : null };
  await saveWb(buildReportWb(EX, D), `C2-Pay-Report-${F.p === 'm' ? F.m : F.y}.xlsx`);
}

const fmtN = (n) => Number(n || 0).toLocaleString('th-TH');
async function loadGmu() { if (ST.gmuLoading) return; ST.gmuLoading = true; try { ST.gmu = await api('mapsUsage'); } catch (e) { ST.gmu = { ac: 0, details: 0, routes: 0, cap: 9000 }; } ST.gmuLoading = false; if (ST.view === 'settings') render(); }
// ===== loaders =====
async function loadMembers() { try { ST.members = (await api('listMembers')).list; } catch (e) { fail(e); ST.members = []; } if (ST.view === 'settings') render(); }
async function loadHistory() {
  try { const [b, a] = await Promise.all([api('bankLog'), api('auditLog')]); ST.bankLog = b.list; ST.audit = a.list; } catch (e) { fail(e); ST.bankLog = []; ST.audit = []; }
  if (ST.view === 'settings') render();
}
async function loadCounts() { try { ST.wiz.counts = (await api('trialCounts')).counts; } catch (e) { fail(e); ST.wiz.counts = {}; } if (ST.view === 'settings') render(); }
async function reloadMe() { const r = await api('me'); ST.me = r.me; ST.settings = r.settings; ST.trialMode = r.trialMode; ST.custodianName = r.custodianName; if (ST.me.role === 'none') { showNoPerm(); return false; } return true; }

// ===== files =====
function readFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);
    if (file.type === 'application/pdf') {
      if (file.size > 1.5 * 1024 * 1024) return reject(new Error('PDF ใหญ่เกิน 1.5 MB'));
      const fr = new FileReader(); fr.onload = () => resolve({ name: file.name, type: file.type, data: fr.result }); fr.onerror = () => reject(new Error('อ่านไฟล์ไม่ได้')); fr.readAsDataURL(file); return;
    }
    if (!/^image\//.test(file.type)) return reject(new Error('แนบได้เฉพาะรูปหรือ PDF'));
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { // ย่อรูปให้ด้านยาวไม่เกิน 1600px และบีบเป็น JPEG
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)); const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url); resolve({ name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', data: cv.toDataURL('image/jpeg', 0.82) });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(/heic|heif/i.test(file.type + file.name) ? 'ไฟล์ HEIC ของ iPhone เปิดไม่ได้ · ถ่ายภาพหน้าจอรูปนั้นแล้วแนบใหม่' : 'เปิดรูปไม่ได้ · ลองแนบเป็น JPG/PNG')); }; img.src = url;
  });
}
// ===== เปิดอยู่ใน Google Sites (iframe) · window.print() และการดาวน์โหลดถูกบล็อก → พิมพ์ผ่านหน้าต่างใหม่ =====
const IN_FRAME = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
function printNow() {
  if (!IN_FRAME) { window.print(); return; }
  const pages = $('#printv .pages'); if (!pages) return;
  const w = window.open('', '_blank');
  if (!w) { framePrintHelp(); return; }
  const base = location.href.split('#')[0].replace(/[^/]*$/, '');
  // ฝัง CSS ของแอปและรูปลงในหน้าต่างพิมพ์เลย (ไม่ต้องโหลดซ้ำ) · ฟอนต์ Google ใช้ลิงก์เดิม
  let css = '';
  [...document.styleSheets].forEach((sh) => { try { if (sh.href && /fonts\.googleapis/.test(sh.href)) css += `<link rel="stylesheet" href="${sh.href}">`; else css += `<style>${[...sh.cssRules].map((r) => r.cssText).join('\n')}</style>`; } catch (e) { if (sh.href) css += `<link rel="stylesheet" href="${sh.href}">`; } });
  const imgs = {}; pages.querySelectorAll('img').forEach((im) => { const k = im.getAttribute('src'); if (imgs[k] || !im.naturalWidth) return; try { const cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight; cv.getContext('2d').drawImage(im, 0, 0); imgs[k] = cv.toDataURL('image/png'); } catch (e) { /* ใช้ลิงก์เดิม */ } });
  let html = pages.innerHTML; Object.entries(imgs).forEach(([k, v]) => { html = html.split(`src="${k}"`).join(`src="${v}"`); });
  const title = ($('#printv .pbar b') || {}).textContent || 'C2-Pay';
  w.document.open();
  w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base href="${base}"><title>${esc(title)} · พิมพ์</title><script>(function(){var t0=Date.now(),done=false;function go(){if(done)return;if(document.readyState==='complete'||Date.now()-t0>4000){done=true;setTimeout(function(){window.print();},250);}else setTimeout(go,200);}setTimeout(go,300);})();<\/script>${css}
    <style>body{background:#E8EDEA;display:block}#printv{position:static!important;display:block!important;background:transparent}#printv .pbar{position:sticky;top:0;z-index:5}@media print{#printv .pbar{display:none!important}}</style></head>
    <body><div id="printv" class="printv on"><div class="pbar"><b>${esc(title)}</b><small>หน้าต่างพิมพ์ · ถ้าหน้าต่างพิมพ์ไม่ขึ้น กดปุ่มนี้</small><span style="margin-left:auto;display:flex;gap:8px"><button class="btn pri sm" onclick="window.print()">พิมพ์ / บันทึก PDF</button><button class="btn sm" onclick="window.close()">ปิด</button></span></div><div class="pages">${html}</div></div></body></html>`);
  w.document.close();
}
function framePrintHelp() {
  toast('เบราว์เซอร์บล็อกหน้าต่างใหม่ · กด "เปิดในแท็บใหม่" แล้วพิมพ์จากแท็บนั้น', 'error');
  const bar = $('#printv .pbar'); if (bar && !bar.querySelector('[data-act="openTab"]')) bar.insertAdjacentHTML('beforeend', `<button class="btn sm" data-act="openTab">${ms('open_in_new')}เปิดในแท็บใหม่</button>`);
}
function saveBlob(name, blob) {
  if (IN_FRAME) { // Google Sites บล็อกการดาวน์โหลดใน iframe → ดาวน์โหลดผ่านหน้าต่างใหม่
    const w = window.open('', '_blank');
    if (w) { let url; try { url = w.URL.createObjectURL(blob); } catch (e) { url = URL.createObjectURL(blob); } w.document.open(); w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(name)}</title></head><body style="font-family:Tahoma,sans-serif;padding:32px;color:#201E1D"><p>กำลังดาวน์โหลด <b>${esc(name)}</b> …</p><p><a id="dl" href="${url}" download="${esc(name)}" style="color:#3F654D">ถ้าไฟล์ไม่เริ่มดาวน์โหลด กดที่นี่</a></p><p style="color:#5F6C65;font-size:13px">ดาวน์โหลดเสร็จแล้วปิดแท็บนี้ได้เลย</p><script>setTimeout(function(){document.getElementById('dl').click();},200);<\/script></body></html>`); w.document.close(); return; }
    toast('เบราว์เซอร์บล็อกหน้าต่างใหม่ · กด "เปิดในแท็บใหม่" ที่มุมขวาบน แล้วส่งออกอีกครั้ง', 'error');
  } const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('โหลดตัวสร้าง Excel ไม่ได้')); document.head.appendChild(s); }); }

let backupCache = null;
async function doDownload(kind) {
  if (!backupCache || Date.now() - backupCache.t > 20 * 60 * 1000) backupCache = { t: Date.now(), data: await api('trialBackup') };
  const day = new Date().toISOString().slice(0, 10); const bk = backupCache.data;
  if (kind === 'json') saveBlob(`C2-Pay-backup-${day}.json`, new Blob([JSON.stringify(bk, null, 2)], { type: 'application/json' }));
  else {
    if (!window.XLSX) await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
    const wb = XLSX.utils.book_new();
    Object.entries(bk.data).forEach(([k, rows]) => {
      const flat = rows.map((r) => Object.fromEntries(Object.entries(r).map(([a, b]) => [a, b && typeof b === 'object' ? JSON.stringify(b) : b])));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(flat.length ? flat : [{ ว่าง: '' }]), k.replace('pay_', '').slice(0, 31));
    });
    XLSX.writeFile(wb, `C2-Pay-backup-${day}.xlsx`);
  }
  ST.wiz.dl[kind] = true;
}

// ===== events =====
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  const a = b.dataset.act, v = b.dataset.v;
  try {
    if (a === 'logout') return logout();
    if (a === 'setupInit') {
      const err = $('#su-err');
      return busy(b, async () => { try { await api('setupInit', { password: $('#su-p').value }); await boot(); } catch (x) { err.textContent = errMsg(x); } });
    }
    if (a === 'go') {
      const item = nav().find((n) => n[0] === v);
      if (item && item[3] === 'soon') { toast('ส่วนนี้จะเปิดในรอบถัดไป', 'schedule'); return; }
      if (v === 'req' && !(ST.form && ST.view === 'req')) ST.form = null;
      if (v !== 'clr') { ST.clr = null; ST.clrPre = false; } if (v !== 'adv') ST.ac = null; if (v !== 'pc') ST.pcForm = '';
      ST.view = v; ST.bankEdit = null; closeDrawer(); render(); $('#view').scrollTop = 0; return;
    }
    if (a === 'goSet') { ST.view = 'settings'; ST.setTab = v; render(); return; }
    if (a === 'mini') { $('#app').classList.toggle('mini'); return; }
    if (a === 'refresh') return busy(b, async () => { if (await reloadMe()) { ST.members = null; ST.bankLog = null; ST.wiz.counts = null; ST.draft = null; ST.trv = null; ST.payq = null; ST.pc = null; ST.ledger = null; ST.apv = null; render(); toast('โหลดข้อมูลใหม่แล้ว'); } });
    if (await trvClick(a, v, b)) return;
    if (await r5Click(a, v, b)) return;
    if (await pushClick(a, v, b)) return;
    if (a === 'ackNotice') return busy(b, async () => { await api('ackNotice'); ST.me.bankNotice = null; render(); });
    if (a === 'setTab') { ST.setTab = v; ST.bankEdit = null; if (v === 'trial') { ST.wiz = { step: 1, scope: 'A', counts: null, dl: { json: false, xlsx: false } }; backupCache = null; } if (v === 'history') ST.bankLog = null; render(); return; }
    // settings
    if (a === 'catAdd') { const x = $('#cat-new').value.trim(); if (x && !ST.draft.cats.includes(x)) ST.draft.cats.push(x); render(); return; }
    if (a === 'catDel') { ST.draft.cats.splice(+v, 1); render(); return; }
    if (a === 'custAdd') { ST.draft.customers.push({ name: '', lat: null, lng: null }); render(); const ins = document.querySelectorAll('[data-cust][data-k="name"]'); ins[ins.length - 1]?.focus(); return; }
    if (a === 'custDel') { ST.draft.customers.splice(+v, 1); render(); return; }
    if (a === 'vehAdd') { (ST.draft.vehicles = ST.draft.vehicles || []).push({ id: '', plate: '', prov: '', name: '', car: 'fuel' }); render(); const ins = document.querySelectorAll('[data-veh][data-k="plate"]'); ins[ins.length - 1]?.focus(); return; }
    if (a === 'vehDel') { ST.draft.vehicles.splice(+v, 1); render(); return; }
    if (a === 'resetDraft') { ST.draft = null; render(); return; }
    if (a === 'saveSettings') return busy(b, async () => {
      const D = ST.draft;
      await api('saveSettings', { settings: D.settings, cats: D.cats, customers: D.customers.filter((c) => c.name.trim()), vehicles: (D.vehicles || []).filter((v) => String(v.plate || '').trim()), home: D.home, defaults: D.defaults, ...(D.orsKey ? { orsKey: D.orsKey.trim() } : {}), ...(D.gmapsKey ? { gmapsKey: D.gmapsKey.trim() } : {}) });
      await reloadMe(); ST.draft = null; ST.gmu = null; render(); toast('บันทึกค่าทั่วไปแล้ว');
    });
    if (a === 'bankEdit') { ST.bankEdit = v; render(); $('#bk-no, #bk-co')?.focus(); return; }
    if (a === 'bankCancel') { ST.bankEdit = null; render(); return; }
    if (a === 'bankSave') {
      const ok = v === 'company' ? need([['#bk-bank', 'ธนาคาร'], ['#bk-co', 'บัญชีบริษัท', vAcc], ['#bk-adv', 'บัญชีเงินสำรองจ่าย', vAcc], ['#bk-why', 'เหตุผล'], ['#bk-pw', 'รหัสผ่าน']])
        : need([['#bk-bank', 'ธนาคาร'], ['#bk-no', 'เลขที่บัญชี', vAcc], ['#bk-name', 'ชื่อบัญชี'], ['#bk-file', 'ไฟล์สมุดบัญชี', vFileOk], ['#bk-why', 'เหตุผล'], ['#bk-pw', 'รหัสผ่าน']]);
      if (!ok) return;
    }
    if (a === 'bankSave') return busy(b, async () => {
      const common = { target: v, reason: $('#bk-why').value, password: $('#bk-pw').value };
      if (v === 'company') await api('setBank', { ...common, bankName: $('#bk-bank').value, accCo: $('#bk-co').value, accAdv: $('#bk-adv').value });
      else {
        const file = await readFile($('#bk-file').files[0]);
        await api('setBank', { ...common, bank: $('#bk-bank').value, no: $('#bk-no').value, name: $('#bk-name').value, file });
      }
      ST.bankEdit = null; ST.members = null; ST.bankLog = null; await reloadMe(); render(); toast('บันทึกเลขบัญชีแล้ว');
    });
    if (a === 'fileView') return busy(b, async () => {
      const r = await api('fileGet', { path: v }); const w = window.open('', '_blank');
      if (w) { w.document.title = 'สำเนาหน้าสมุดบัญชี'; w.document.body.style.margin = '0'; w.document.body.innerHTML = r.dataUrl.startsWith('data:application/pdf') ? `<iframe src="${r.dataUrl}" style="border:0;width:100vw;height:100vh"></iframe>` : `<img src="${r.dataUrl}" style="max-width:100%">`; }
      else toast('เบราว์เซอร์บล็อกหน้าต่างใหม่ อนุญาต pop-up แล้วลองอีกครั้ง', 'error');
    });
    if (a === 'handover') return busy(b, async () => {
      if (!need([['#ho-to', 'คนที่จะส่งต่อ'], ['#ho-pw', 'รหัสผ่าน']])) return; const to = $('#ho-to').value;
      await api('handover', { toId: to, password: $('#ho-pw').value }); await reloadMe(); ST.members = null; ST.setTab = 'users'; render(); toast('ส่งต่อสิทธิ์ผู้ดูแลเลขบัญชีแล้ว');
    });
    // trial
    if (a === 'wizStep') { ST.wiz.step = +v; render(); return; }
    if (a === 'dl') return busy(b, async () => { await doDownload(v); render(); toast('ดาวน์โหลดแล้ว', 'download_done'); });
    if (a === 'trialClear' && !need([['#cf-t', 'ข้อความยืนยัน', (x) => x === CLEAR_PHRASE ? '' : `พิมพ์ "${CLEAR_PHRASE}" ให้ตรง`], ['#cf-p', 'รหัสผ่าน']])) return;
    if (a === 'trialClear') return busy(b, async () => {
      const r = await api('trialClear', { scope: ST.wiz.scope, phrase: $('#cf-t').value, password: $('#cf-p').value });
      const n = Object.values(r.deleted || {}).reduce((t, x) => t + x, 0);
      ST.wiz = { step: 1, scope: 'A', counts: null, dl: { json: false, xlsx: false } }; backupCache = null; ST.members = null; ST.bankLog = null; ST.draft = null;
      await reloadMe(); render(); toast(`ล้างข้อมูลแล้ว ${n} รายการ`, 'delete_forever');
    });
    if (a === 'trialEnd' && !need([['#te-pw', 'รหัสผ่าน']])) return;
    if (a === 'trialEnd') return busy(b, async () => {
      await api('trialEnd', { password: $('#te-pw').value }); await reloadMe(); ST.setTab = 'general'; render(); toast('ปิดโหมดทดลองแล้ว · เริ่มใช้งานจริง', 'rocket_launch');
    });
  } catch (x) { fail(x); }
});

// ===== ค้นหาสถานที่ (ลูกค้าในระบบ + Google Maps) =====
const gmLink = (pts) => { if (!pts || pts.length < 2) return ''; const p = (x) => `${x.lat},${x.lng}`; const mid = pts.slice(1, -1).map(p).join('|'); return `https://www.google.com/maps/dir/?api=1&origin=${p(pts[0])}&destination=${p(pts[pts.length - 1])}${mid ? `&waypoints=${encodeURIComponent(mid)}` : ''}&travelmode=driving`; };
const areaOf = (addr) => { let x = String(addr || '').replace(/[,\s]*(ประเทศไทย|Thailand)\s*$/i, '').trim(); if (x.includes(',')) { const p = x.split(',').map((y) => y.trim()).filter(Boolean); x = (p[p.length - 1] || '').replace(/\s*\d{5}\s*$/, '').trim(); } else { const m = x.match(/([^\s]+)\s*\d{5}\s*$/); if (m) x = m[1]; } return x.replace(/^(จังหวัด|จ\.)\s*/, '').trim(); };
const TA = { key: null, q: '', local: [], g: [], hi: 0, session: '', loading: false, off: '', t: null, seq: 0, picking: false };
const TA_CACHE = new Map(); // คำค้น → ผล Google (จำในหน้านี้จนกว่าจะรีเฟรช)
const newSession = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
function taInput(el, key) {
  if (TA.key !== key) { TA.key = key; TA.session = newSession(); }
  TA.q = el.value.trim(); TA.hi = 0; clearTimeout(TA.t);
  const ql = TA.q.toLowerCase();
  TA.local = key === 'cust' || !ql ? [] : (ST.settings.customers || []).filter((c) => c.name.toLowerCase().includes(ql)).slice(0, 5);
  TA.g = []; TA.off = '';
  if (key !== 'cust' && (ST.settings.customers || []).some((c) => c.name === TA.q)) { taClose(); return; } // ตรงกับลูกค้าในระบบแล้ว ไม่ต้องค้นต่อ
  TA.loading = !!(ST.settings.hasGmaps && TA.q.length >= 2);
  taDraw();
  if (!TA.loading) return;
  const my = ++TA.seq;
  // รอบ 26: คำค้นเดิม (เช่น ลบตัวอักษรแล้วพิมพ์กลับ) ใช้ผลที่จำไว้ ไม่เรียก Google ซ้ำ · รอหยุดพิมพ์ 0.6 วินาที (เดิม 0.3) เพื่อลดจำนวนครั้งที่นับโควตา
  const hit = TA_CACHE.get(TA.q);
  if (hit) { TA.g = hit; TA.loading = false; taDraw(); return; }
  TA.t = setTimeout(async () => {
    try { const q = TA.q, r = await api('placeSearch', { q, session: TA.session }); if (!r.off && r.list && r.list.length) { TA_CACHE.set(q, r.list); if (TA_CACHE.size > 300) TA_CACHE.delete(TA_CACHE.keys().next().value); } if (my !== TA.seq) return; TA.g = r.list || []; TA.off = r.off || ''; }
    catch (e) { if (my === TA.seq) TA.off = 'error'; }
    if (my === TA.seq) { TA.loading = false; taDraw(); }
  }, 600);
}
const taBox = () => TA.key === null ? null : document.getElementById(`ta-${TA.key}`);
const taItems = () => [...TA.local.map((c) => ({ t: 'local', c })), ...TA.g.map((g) => ({ t: 'g', g }))];
function taDraw() {
  const box = taBox(); if (!box) return;
  const items = taItems(); const inp = TA.key === 'cust' ? $('#cust-q') : document.getElementById(`f-stop-${TA.key}`);
  if (!TA.q || (!items.length && !TA.loading && !TA.off && TA.key !== 'cust' && !ST.settings.hasGmaps)) { box.hidden = true; inp && inp.setAttribute('aria-expanded', 'false'); return; }
  let k = -1; const row = (ic, a, b, tag, cls) => { k++; return `<div class="ta-i ${k === TA.hi ? 'on' : ''}" role="option" data-ta="${k}">${ms(ic, 'style="color:var(--brand)"')}<span class="ta-t"><b>${esc(a)}</b>${b ? `<small>${esc(b)}</small>` : ''}</span>${tag ? `<span class="pill ${cls}">${tag}</span>` : ''}</div>`; };
  let h = '';
  if (TA.local.length) h += `<small class="ta-h">ลูกค้าในระบบ</small>` + TA.local.map((c) => row('storefront', c.name, c.lat != null ? 'มีพิกัดแล้ว' : 'ยังไม่มีพิกัด · กรอกระยะทางเอง', 'ลูกค้า', 'p-closed')).join('');
  if (ST.settings.hasGmaps) {
    h += `<small class="ta-h">จาก Google Maps</small>`;
    if (TA.loading) h += `<div class="ta-i"><span class="spin"></span><span>กำลังค้นหา…</span></div>`;
    else if (TA.g.length) h += TA.g.map((g) => row('location_on', g.main, g.sub, 'Google', 'p-open')).join('');
    else h += `<div class="ta-i" style="color:var(--sub)">${TA.off === 'cap' ? 'ใช้ Google ครบโควตาเดือนนี้แล้ว · กรอกระยะทางเอง' : TA.off === 'user' ? 'ค้นหาครบจำนวนต่อวันแล้ว' : TA.off === 'badkey' ? 'คีย์ Google Maps ใช้ไม่ได้ · แจ้ง Admin' : TA.off === 'error' ? 'ค้นหาไม่ได้ตอนนี้' : TA.q.length < 2 ? 'พิมพ์อย่างน้อย 2 ตัวอักษร' : 'ไม่พบสถานที่'}</div>`;
    h += `<div class="ta-pw">powered by Google</div>`;
  } else if (!TA.local.length) h += `<div class="ta-i" style="color:var(--sub)">${TA.key === 'cust' ? 'ยังไม่ได้ตั้งคีย์ Google Maps' : 'ไม่อยู่ในรายชื่อลูกค้า · กรอกระยะทางเอง'}</div>`;
  box.innerHTML = h; box.hidden = false; inp && inp.setAttribute('aria-expanded', 'true');
}
function taClose() { const box = taBox(); if (box) box.hidden = true; TA.key = null; TA.q = ''; TA.seq++; }
async function taPick(k) {
  const it = taItems()[k]; if (!it) return; const key = TA.key, session = TA.session;
  TA.picking = true;
  try {
    if (it.t === 'local') { const f = ST.form; f.stops[+key] = it.c.name; f.geo[+key] = null; taClose(); render(); refreshRoute(); return; }
    const box = taBox(); if (box) box.innerHTML = `<div class="ta-i"><span class="spin"></span><span>กำลังดึงพิกัด…</span></div>`;
    const p = await api('placePick', { placeId: it.g.placeId, session });
    const area = areaOf(p.address); const name = area && !p.name.includes(area) ? `${p.name} · ${area}` : p.name;
    taClose();
    if (key === 'cust') {
      if (ST.draft.customers.some((c) => c.name === name)) { toast('มีลูกค้าชื่อนี้แล้ว', 'info'); return; }
      ST.draft.customers.push({ name, lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 }); render(); toast(`เพิ่ม ${name} แล้ว · กดบันทึกค่าทั่วไป`); return;
    }
    const f = ST.form; f.stops[+key] = name; f.geo[+key] = { lat: p.lat, lng: p.lng }; render(); refreshRoute();
  } catch (e) { fail(e); } finally { TA.picking = false; }
}
document.addEventListener('mousedown', (e) => { const it = e.target.closest('.ta-i[data-ta]'); if (it) { e.preventDefault(); taPick(+it.dataset.ta); } });
document.addEventListener('focusout', (e) => { if (e.target.matches('[data-stop], #cust-q')) setTimeout(() => { if (!TA.picking && document.activeElement !== e.target) taClose(); }, 120); });
document.addEventListener('keydown', (e) => {
  if (TA.key === null || !e.target.matches('[data-stop], #cust-q')) return; const n = taItems().length;
  if (e.key === 'ArrowDown' && n) { e.preventDefault(); TA.hi = (TA.hi + 1) % n; taDraw(); }
  else if (e.key === 'ArrowUp' && n) { e.preventDefault(); TA.hi = (TA.hi - 1 + n) % n; taDraw(); }
  else if (e.key === 'Enter' && n && !taBox().hidden) { e.preventDefault(); taPick(TA.hi); }
  else if (e.key === 'Escape' || e.key === 'Tab') taClose();
});

// ===== events: รอบ 2 =====
async function reloadTrv() { ST.trv = await api('trvList'); ST.payq = null; ST.pc = null; ST.ledger = null; ST.apv = null; }
const fileOf = async (inp) => inp && inp.files && inp.files[0] ? readFile(inp.files[0]) : null;
/** หลายไฟล์ (ใบแจ้งหนี้/บิล EXP) สูงสุด 10 */
const filesOf = async (inp) => { const L = inp && inp.files ? [...inp.files].slice(0, 10) : []; const out = []; for (const f of L) out.push(await readFile(f)); if (out.reduce((t, f) => t + String(f.data).length, 0) > 8e6) throw new Error('ไฟล์รวมใหญ่เกินไป · แนบทีละ 2–3 ไฟล์ (กดแนบบิลเพิ่มได้หลายครั้ง)'); return out; };
const docFiles = (d) => (d.files && d.files.length ? d.files : d.file ? [d.file] : []);
async function trvClick(a, v, b) {
  if (a === 'more') { ST.view = 'more'; closeDrawer(); render(); return true; }
  if (a === 'newReq') { ST.form = newForm(); ST.view = 'req'; closeDrawer(); render(); refreshRoute(); return true; }
  if (a === 'openDoc') { drawDoc(v); return true; }
  if (a === 'closeDrawer') { if (ST.ceoBack && isCeo()) { ceoBackToBatch(); return true; } closeDrawer(); return true; }
  if (a === 'expAttach') {
    const d = doc(ST.openNo); const inp = $('#x-files'); if (!d || !inp || !inp.files.length) { toast('เลือกไฟล์บิลก่อน', 'error'); return true; }
    await busy(b, async () => { const files = await filesOf(inp); const r = await api('docAttach', { no: d.no, files }); await reloadTrv(); ST.ledger = null; render(); drawDoc(d.no); toast(`แนบบิลแล้ว ${r.added} ไฟล์ · รวม ${r.total} ไฟล์`, 'attach_file'); });
    return true;
  }
  if (a === 'tripAsk') { const d = doc(ST.openNo); if (!d) return true; const box = $('#tripBox'); if (box) { box.innerHTML = tripForm(d, v); box.scrollIntoView({ block: 'nearest' }); setTimeout(() => $(v === 'post' ? '#tp-go' : '#tp-note')?.focus(), 60); } return true; }
  if (a === 'tripGo') {
    const d = doc(ST.openNo); if (!d) return true;
    if (v === 'post' && !need([['#tp-go', 'วันไปใหม่'], ['#tp-note', 'เหตุผลที่เลื่อน']])) return true;
    if (v === 'cancel' && !need([['#tp-note', 'เหตุผลที่ยกเลิก']])) return true;
    if (v === 'adj' && !need([['#tp-fuel', 'ค่าน้ำมันที่จะโอน', vMoney0], ['#tp-note', 'เหตุผลที่ปรับยอด']])) return true;
    if (v === 'xadj' && !need([['#tp-fuel', 'ค่าน้ำมันส่วนเพิ่ม', vMoney0], ['#tp-note', 'เหตุผลที่ปรับยอด']])) return true;
    await busy(b, async () => {
      const note = $('#tp-note').value.trim(); let msg;
      if (v === 'adj') { const r = await api('trvAdjust', { no: d.no, fuel: $('#tp-fuel').value, note }); msg = `ปรับยอดแล้ว · จะโอน ${fmt(r.requested)} บาท${r.batch ? ` · พิมพ์ใบเสนอ ${r.batch} ใหม่ก่อนให้ CEO เซ็น` : ''}`; }
      else if (v === 'xadj') { const r = await api('trvExtAdjust', { no: d.no, fuel: $('#tp-fuel').value, note }); msg = `ปรับยอดต่อทริปแล้ว · ${fmt(r.amount)} บาท${r.batch ? ` · พิมพ์ใบเสนอ ${r.batch} ใหม่ก่อนให้ CEO เซ็น` : ''}`; }
      else if (v && v.startsWith('po:')) { const r = await api('setPayVia', { id: v.slice(3), via: $('#tp-via').value, note }); msg = `เปลี่ยนเป็น${r.via === 'PC' ? 'เงินสำรองจ่าย' : 'โอนเข้าบัญชี'}แล้ว`; } else
      if (v === 'post') { const r = await api('trvPostpone', { no: d.no, go: $('#tp-go').value, note }); msg = `เลื่อนทริปเป็น ${dRange(r.go, r.back)} แล้ว · แจ้งผู้เดินทางแล้ว`; }
      else if (v === 'cancel') { const r = await api('trvCancelTrip', { no: d.no, note }); msg = r.refund ? `ยกเลิกทริปแล้ว · รอ ${d.staffName} คืนเงิน ${fmt(r.refund)} บาท` : 'ยกเลิกทริปแล้ว'; }
      else { const pc = payPcInfo(d); const r = await api('setPayVia', { id: pc.id, via: pc.to, note }); msg = r.paidNow ? `จ่ายเงินสำรองจ่าย ${fmt(r.amount || pc.amount)} บาทแล้ว${r.batch ? ` · ถอดจาก ${r.batch}` : ''}` : r.note ? r.note : `เปลี่ยนเป็น${r.via === 'PC' ? 'เงินสำรองจ่าย' : 'โอนเข้าบัญชี'}แล้ว${r.batch ? ` · ในใบเสนอ ${r.batch}` : ' · รอเข้าใบเสนอ CEO'}`; ST.apv = null; ST.pc = null; }
      await reloadTrv(); ST.apv = null; ST.pc = null; ST.ledger = null; render(); drawDoc(d.no); toast(msg, 'task_alt');
    });
    return true;
  }
  if (a === 'openPreClr') { const d = doc(v); ST.clrNo = v; ST.clrPre = true; ST.clrUi = null; ST.clr = d && d.preClear ? clrFromPre(d) : null; ST.view = 'clr'; closeDrawer(); render(); $('#view').scrollTop = 0; return true; }
  if (a === 'openClr') { const d = doc(v); ST.clrNo = v; ST.clr = null; ST.clrUi = null; ST.clrPre = false; ST.view = 'clr'; closeDrawer(); render(); $('#view').scrollTop = 0; void d; return true; }
  if (a === 'cancelForm') { ST.form = null; ST.view = 'home'; render(); return true; }
  // รอบ 3: สร้างใบใหม่ / เคลียร์เงินทดรอง / สมุด / เงินสำรองจ่าย
  if (a === 'nfType') { if (v === 'TRV') return trvClick('newReq', v, b); if (v === 'PC') { ST.view = 'pc'; ST.pcForm = 'topup'; render(); $('#pc-amt')?.focus(); return true; } ST.nfType = v; render(); return true; }
  if (a === 'nfItemAdd') { ST.nf.items.push({ desc: '', amount: '' }); render(); document.getElementById(`ni-d-${ST.nf.items.length - 1}`)?.focus(); return true; }
  if (a === 'nfItemDel') { ST.nf.items.splice(+v, 1); render(); return true; }
  if (a === 'nfReset') { ST.nf = null; render(); return true; }
  if (a === 'nfSave') { await nfSave(b); return true; }
  if (a === 'rmbPay') {
    const no = ST.openNo, src = (document.querySelector('input[name="rsrc"]:checked') || {}).value;
    if (!src) { toast('กรอกข้อมูลไม่ครบ: เลือกวิธีจ่ายคืน (เงินสำรองจ่าย / โอน)', 'error'); return true; }
    await busy(b, async () => { await api('rmbPay', { no, src }); await reloadTrv(); ST.pc = null; ST.ledger = null; ST.payq = null; render(); drawDoc(no); toast(src === 'PC' ? `${no} จ่ายคืนเงินสำรองจ่ายแล้ว · ปิดใบ` : `${no} เข้ารายการรอเข้าใบเสนอ CEO แล้ว`); });
    return true;
  }
  // รอบ 4: ต่อทริป · ใบสำคัญ · รายงาน
  if (a === 'openExt') { const d = doc(v); ST.form = extForm(d); ST.view = 'req'; closeDrawer(); render(); $('#view').scrollTop = 0; refreshRoute(); return true; }
  if (a === 'extOk') { const no = ST.openNo, src = (document.querySelector('input[name="xsrc"]:checked') || {}).value; if (doc(no).extReq.amount > 0 && !src) { toast('กรอกข้อมูลไม่ครบ: เลือกวิธีจ่ายเงินส่วนเพิ่ม', 'error'); return true; }
    await busy(b, async () => { await api('trvExtDecide', { no, decision: 'approve', src }); await reloadTrv(); render(); drawDoc(no); toast(`อนุมัติต่อทริปแล้ว · ${src === 'PC' ? 'เข้ารายการรอเข้าใบเสนอ CEO (CEO อนุมัติแล้วจ่ายเงินสด)' : 'เข้ารายการรอเข้าใบเสนอ CEO'}`); }); return true; }
  if (a === 'extNoAsk') { $('#noteBox').innerHTML = `<div class="field"><label for="dn">เหตุผลที่ไม่อนุมัติต่อทริป</label><input class="inp" id="dn"></div><button class="btn danger block" style="margin-top:6px" data-act="extNoGo">${ms('block')}ยืนยันไม่อนุมัติ</button>`; $('#dn').focus(); return true; }
  if (a === 'extNoGo') { const no = ST.openNo; if (!need([['#dn', 'เหตุผล']])) return true; await busy(b, async () => { await api('trvExtDecide', { no, decision: 'reject', note: $('#dn').value }); await reloadTrv(); render(); drawDoc(no); toast('ไม่อนุมัติต่อทริปแล้ว'); }); return true; }
  if (a === 'extCancel') { const no = ST.openNo; await busy(b, async () => { await api('trvExtCancel', { no }); await reloadTrv(); render(); drawDoc(no); toast('ยกเลิกการต่อทริปแล้ว · กลับเป็นแผนเดิม'); }); return true; }
  if (a === 'voucher') { await busy(b, () => voucherPrint(v)); return true; }
  if (a === 'docReport') { await busy(b, () => docReport(v)); return true; }
  if (a === 'rfP') { ST.rf.p = v; render(); return true; }
  if (a === 'rptXlsx') { await busy(b, rptXlsx); return true; }
  // รอบ 4: ใบเสนอ CEO
  if (a === 'openBatch') { ST.ppOpen = null; ST.ppDrop = null; ST.ppEdit = null; drawBatch(v); return true; }
  if (a === 'apvPrint') { await busy(b, () => apvPrint(v)); return true; }
  if (a === 'apvReport') { await busy(b, () => apvReport(v)); return true; }
  // รอบ 23: ใบสำคัญรับเงิน · แบ่งผู้รับเงิน
  if (a === 'recDoc') { await busy(b, () => recFromDoc(v)); return true; }
  if (a === 'recOne' || a === 'recAll') { const [bno, key] = String(v).split('|'); const bt = ST.apv && ST.apv.batches.find((x) => x.no === bno); if (!bt) return true; await busy(b, () => recPrint(recFromBatch(bt, a === 'recOne' ? key : null))); return true; }
  if (a === 'splitOpen') { ST.splitOpen = v; ST.splitDraft = { ...(ST.splitDraft || {}), [v]: { ...((doc(v) || {}).split || {}) } }; drawDoc(v); return true; }
  if (a === 'splitClose') { const no = ST.openNo; ST.splitOpen = null; drawDoc(no); return true; }
  if (a === 'splitSave') { const no = ST.openNo; await busy(b, async () => { const r = await api('trvSplit', { no, split: (ST.splitDraft || {})[no] || {} }); ST.splitOpen = null; await reloadTrv(); ST.apv = null; render(); drawDoc(no); toast(`บันทึกผู้รับเงินแล้ว · ${r.parts.map((p) => `${p.name} ${fmt(p.amount)}`).join(' · ')}${r.batch ? ` · พิมพ์ใบเสนอ ${r.batch} ใหม่` : ''}`, 'group'); }); return true; }
  if (a === 'apvMonthReport') { apvMonthReport(v); return true; }
  if (a === 'apvTab') { ST.apvTab = v; render(); window.scrollTo(0, 0); return true; }
  if (a === 'apvMonth') { ST.apvMonth = v; render(); return true; }
  if (a === 'doPrint') { printNow(); return true; }
  if (a === 'openTab') { window.open(location.href.split('#')[0], '_blank', 'noopener'); return true; }
  if (a === 'closePrint') { $('#printv')?.classList.remove('on'); return true; }
  if (a === 'apvCreate') {
    const ids = ST.apv.wait.filter((x) => !ST.unsel.has(x.id)).map((x) => x.id);
    const pend = ST.apv.wait.filter((x) => ids.includes(x.id) && x.bankPending && !ST.bconf.has(x.id));
    if (pend.length) { pend.forEach((x, i) => { const el = document.querySelector(`[data-bconf="${CSS.escape(x.id)}"]`); if (el) { el.closest('label').classList.add('bad'); if (!i) el.focus(); } }); toast(`กรอกข้อมูลไม่ครบ: ติ๊กยืนยันบัญชีที่เพิ่งเปลี่ยนของ ${[...new Set(pend.map((x) => x.payee))].join(', ')} (${pend.length} รายการ)`, 'error'); return true; }
    await busy(b, async () => { const r = await api('apvCreate', { ids, bankConfirmed: [...ST.bconf] }); ST.unsel = new Set(); ST.bconf = new Set(); await reloadTrv(); await loadApv(); drawBatch(r.no); toast(r.skipNo ? `สร้าง ${r.no} (เสนอ CEO) และ ${r.skipNo} (ส่วนต่างไม่เกินเพดาน ไม่ต้องเสนอ CEO)` : (ST.apv.batches.find((x) => x.no === r.no) || {}).ceoSkip ? `สร้าง ${r.no} แล้ว · ส่วนต่างไม่เกินเพดาน ไม่ต้องเสนอ CEO` : `สร้าง ${r.no} แล้ว · พิมพ์เสนอ CEO`, 'approval'); });
    return true;
  }
  if (a === 'apvCeo') {
    const no = ST.openBatch, keep = [...document.querySelectorAll('[data-keep]')].filter((x) => x.checked).map((x) => x.dataset.keep);
    const notes = {}; document.querySelectorAll('[data-keep]').forEach((x) => { if (!x.checked) notes[x.dataset.keep] = ($(`#kn-${CSS.escape(x.dataset.keep)}`) || {}).value || ''; });
    if (!keep.length) { toast('กรอกข้อมูลไม่ครบ: ต้องมีรายการที่ CEO อนุมัติอย่างน้อย 1 รายการ (ถ้าไม่อนุมัติทั้งใบ ให้ยกเลิกใบเสนอ)', 'error'); return true; }
    if (!need([['#b-scan', 'สแกนใบที่ CEO เซ็น', vSlip]])) return true;
    await busy(b, async () => { const scan = await fileOf($('#b-scan')); const r = await api('apvCeo', { no, keep, notes, scan }); await reloadTrv(); await loadApv(); drawBatch(no); toast(`CEO อนุมัติ ${r.kept} รายการ${r.dropped ? ` · ${r.dropped} รายการกลับไปรอ` : ''}`, 'verified'); });
    return true;
  }
  if (a === 'apvSent') { const no = ST.openBatch; await busy(b, async () => { await api('apvSent', { no, ref: $('#b-ref').value }); await loadApv(); drawBatch(no); toast('ส่งเรื่องเข้าระบบแล้ว · รอ COO'); }); return true; }
  if (a === 'apvPaid') {
    const no = ST.openBatch; ST.ppOpen = null; if (!need([['#b-date', 'วันที่โอน'], ['#b-slip', 'สลิปการโอน', vSlip]])) return true;
    await busy(b, async () => { const slip = await fileOf($('#b-slip')); await api('apvPaid', { no, slip, date: $('#b-date').value }); await reloadTrv(); await loadApv(); drawBatch(no); toast(`${no} โอนสำเร็จ · ใบเบิกเดินต่อแล้ว`, 'task_alt'); });
    return true;
  }
  if (a === 'ppOpen') { ST.ppOpen = v || null; ST.ppDrop = null; drawBatch(ST.openBatch); if (v) setTimeout(() => document.querySelector(`[data-pp="${v}"]`)?.scrollIntoView({ block: 'nearest' }), 50); return true; }
  if (a === 'ppDropAsk') { ST.ppDrop = v; ST.ppOpen = null; drawBatch(ST.openBatch); setTimeout(() => $('#pp-note')?.focus(), 50); return true; }
  if (a === 'ppEdit') { ST.ppEdit = v || null; ST.ppOpen = null; drawBatch(ST.openBatch); return true; }
  if (a === 'ppEditSave') {
    const no = ST.openBatch; if (!need([['#pe-note', 'เหตุผลที่แก้']])) return true;
    const sl = $('#pe-slip'); if (sl && sl.files[0] && !need([['#pe-slip', 'สลิปใหม่', vFileOk]])) return true;
    await busy(b, async () => { const slip = sl && sl.files[0] ? await fileOf(sl) : null; await api('apvSlipEdit', { no, key: v, slip, date: $('#pe-date').value, note: $('#pe-note').value.trim() }); ST.ppEdit = null; await reloadTrv(); await loadApv(); drawBatch(no); toast('แก้ไขหลักฐานแล้ว · เก็บของเดิมไว้ในประวัติ', 'task_alt'); });
    return true;
  }
  if (a === 'ppCash') {
    const no = ST.openBatch; if (!need([['#pp-date', 'วันที่จ่าย']])) return true;
    await busy(b, async () => { const r = await api('apvPaidCash', { no, key: v, date: $('#pp-date').value, note: $('#pp-cnote').value }); ST.ppOpen = null; await reloadTrv(); ST.pc = null; await loadApv(); drawBatch(no);
      toast(r.done ? `${no} จ่ายครบทุกคนแล้ว` : `จ่ายเงินสำรองจ่าย ${fmt(r.amount)} บาทแล้ว · ใบของคนนี้เดินต่อแล้ว`, 'task_alt'); });
    return true;
  }
  if (a === 'ppSave') {
    const no = ST.openBatch; if (!need([['#pp-date', 'วันที่โอน'], ['#pp-slip', 'สลิปการโอน', vSlip]])) return true;
    await busy(b, async () => { const slip = await fileOf($('#pp-slip')); const r = await api('apvPaidPerson', { no, key: v, slip, date: $('#pp-date').value }); ST.ppOpen = null; await reloadTrv(); await loadApv(); drawBatch(no);
      toast(r.done ? `${no} โอนครบทุกคนแล้ว` : 'บันทึกการโอนแล้ว · ใบของคนนี้เดินต่อแล้ว', 'task_alt'); });
    return true;
  }
  if (a === 'ppDrop') {
    const no = ST.openBatch; if (!need([['#pp-note', 'เหตุผลที่ถอดออก']])) return true;
    await busy(b, async () => { const r = await api('apvDropPerson', { no, key: v, note: $('#pp-note').value }); ST.ppDrop = null; await reloadTrv(); await loadApv();
      if (r.status === 'cancelled') { closeDrawer(); toast(`${no} ไม่มีรายการเหลือ · ยกเลิกใบเสนอแล้ว`); } else { drawBatch(no); toast('ถอดออกแล้ว · รายการกลับไปรอเข้าใบเสนอใหม่'); } });
    return true;
  }
  if (a === 'apvCancelAsk') { $('#noteBox').innerHTML = `<div class="field"><label for="dn">เหตุผลที่ยกเลิกใบเสนอ</label><input class="inp" id="dn"></div><button class="btn danger block" style="margin-top:6px" data-act="apvCancelGo">${ms('block')}ยืนยันยกเลิกใบเสนอ</button>`; $('#dn').focus(); return true; }
  if (a === 'apvCancelGo') { const no = ST.openBatch; if (!need([['#dn', 'เหตุผล']])) return true; await busy(b, async () => { await api('apvCancel', { no, note: $('#dn').value }); await reloadTrv(); await loadApv(); closeDrawer(); toast(`ยกเลิก ${no} แล้ว · รายการกลับไปรอ`); }); return true; }
  if (a === 'pcrRequest') { await busy(b, async () => { const r = await api('pcrRequest'); ST.pc = null; ST.pcForm = ''; ST.apv = null; render(); toast(`ส่งเบิกชดเชย ${fmt(r.amount)} บาท เข้ารายการรอใบเสนอ CEO แล้ว`, 'approval'); }); return true; }
  if (a === 'pcrCancel') { await busy(b, async () => { await api('pcrCancel'); ST.pc = null; ST.apv = null; render(); toast('ยกเลิกคำขอเบิกชดเชยแล้ว'); }); return true; }
  if (a === 'openAdv') { ST.advNo = v; ST.ac = null; ST.view = 'adv'; closeDrawer(); render(); $('#view').scrollTop = 0; return true; }
  if (a === 'acAdd') { ST.ac.receipts.push({ desc: '', cat: cats()[0], amount: '', file: null, noRcpt: false, why: '' }); render(); document.getElementById(`ac-d-${ST.ac.receipts.length - 1}`)?.focus(); return true; }
  if (a === 'acDel') { ST.ac.receipts.splice(+v, 1); render(); return true; }
  if (a === 'acSave') { await acSave(b); return true; }
  if (a === 'ledgerXlsx') { await busy(b, ledgerXlsx); return true; }
  if (a === 'pcForm') { ST.pcForm = v; render(); (v === 'count' ? $('#pc-count') : v === 'topup' ? $('#pc-amt') : null)?.focus(); return true; }
  if (a === 'pcCount') {
    const P = ST.pc, cnt = $('#pc-count').value.trim(), diff = cnt === '' ? 0 : Math.round((Number(cnt) - P.balance) * 100) / 100;
    if (!need([['#pc-count', 'เงินที่นับได้', vMoney0], ...(diff !== 0 ? [['#pc-cnote', 'เหตุผลที่ยอดไม่ตรง']] : [])])) return true;
    await busy(b, async () => { const r = await api('pcCount', { counted: cnt, note: $('#pc-cnote').value }); ST.pc = null; ST.pcForm = ''; await reloadTrv(); render(); toast(r.diff === 0 ? 'ตรวจนับแล้ว ยอดตรง' : `ปรับยอด ${r.diff > 0 ? '+' : ''}${fmt(r.diff)} บาทแล้ว`); });
    return true;
  }
  // ฟอร์มขอเบิก
  const f = ST.form;
  if (a === 'travDel' && f.lockTrav && f.lockTrav.includes(v)) return true;
  if (a === 'travDel') { f.travelerIds = f.travelerIds.filter((x) => x !== v); render(); return true; }
  if (a === 'optApply' && f.opt) { f.prevOrder = { stops: [...f.stops], geo: [...f.geo] }; f.stops = f.opt.order.map((i) => f.opt.stops[i]); f.geo = f.opt.order.map((i) => f.opt.geo[i] || null); f.optApplied = { save: f.opt.save, src: f.opt.src }; f.opt = null; f.legs = null; render(); refreshRoute(); toast(`จัดลำดับแล้ว ประหยัด ${fmt(f.optApplied.save)} กม.`, 'alt_route'); return true; }
  if (a === 'optUndo' && f.prevOrder) { f.stops = f.prevOrder.stops; f.geo = f.prevOrder.geo; f.prevOrder = null; f.optApplied = null; f.legs = null; render(); refreshRoute(); return true; }
  if (a === 'stopAdd') { /* รอบ 25: 25 แห่งต่อรอบ (ใบใหม่ / ต่อทริปแต่ละครั้ง) · ทั้งใบ 200 */
    const base = f.extNo ? (f.lockN || 0) : 0;
    if (f.stops.length >= 200) { toast('สถานที่ทั้งใบได้สูงสุด 200 แห่ง · แยกเป็นใบใหม่', 'error'); return true; }
    if (f.stops.length - base >= 25) { toast(f.extNo ? 'ต่อทริปครั้งนี้เพิ่มสถานที่ได้สูงสุด 25 แห่ง · ที่เหลือให้ต่อทริปอีกครั้งหลังอนุมัติ' : 'สถานที่ได้สูงสุด 25 แห่งต่อใบ · ที่เหลือให้ใส่ตอนต่อทริป', 'error'); return true; } f.optApplied = null; f.stops.push(''); /* รอบ 24: เพดานเดียวกับหลังบ้าน */ f.geo.push(null); render(); document.getElementById(`f-stop-${f.stops.length - 1}`)?.focus(); return true; }
  if (a === 'stopDel') { f.optApplied = null; f.stops.splice(+v, 1); f.geo.splice(+v, 1); f.legs = null; render(); refreshRoute(); return true; }
  if (a === 'rmAdd') { if ((f.roomList || []).length >= 20) { toast('สูงสุด 20 ห้อง', 'error'); return true; } f.roomList.push({ rate: '', why: '' }); render(); document.getElementById(`f-rm-${f.roomList.length - 1}`)?.focus(); return true; }
  if (a === 'rmDel') { if (+v < (f.lockRm || 0) || f.roomList.length <= 1) return true; f.roomList.splice(+v, 1); render(); return true; }
  if (a === 'hskip') { const s = new Set(f.hotelSkip || []); if (s.has(v)) s.delete(v); else s.add(v); f.hotelSkip = [...s].sort(); render(); return true; }
  if (a === 'exAdd') { f.extras.push({ cat: ST.settings.cats[0] || 'อื่นๆ', desc: '', amount: '' }); render(); return true; }
  if (a === 'exDel') { f.extras.splice(+v, 1); render(); return true; }
  if (a === 'submitReq') {
    const k = calcForm(f);
    const chk = [['#f-title', 'ชื่องาน'], ['#f-go', 'วันไป'], ['#f-back', 'วันกลับ', (x) => !x ? 'ใส่วันกลับ' : x < f.go ? 'วันกลับต้องไม่ก่อนวันไป' : ''], ['#f-stop-0', 'สถานที่', () => f.stops.some((x) => x.trim()) ? '' : 'เพิ่มสถานที่อย่างน้อย 1 แห่ง']];
    if (!(k.km > 0)) chk.push([$('#f-km') || '#f-stop-0', 'ระยะทาง', () => 'ใส่ระยะทางไป-กลับ']);
    if (f.kmManual && f.kmCalc != null && f.kmSrc !== 'est' && Math.abs(k.km - f.kmCalc) >= 0.5) chk.push(['#f-kmr', 'เหตุผลที่แก้ระยะทาง']);
    if (k.paidNights) (f.roomList || []).forEach((r, i) => { if (i >= (f.lockRm || 0) && Number(r.rate) > set().hotel) chk.push([`#f-rmw-${i}`, `เหตุผลที่ห้อง ${i + 1} เกินเกณฑ์`]); });
    if (k.skip.length) chk.push(['#f-hsw', 'เหตุผลที่ไม่เบิกค่าที่พัก']);
    if (!f.extNo) chk.push(['#vehPick', 'รถที่ใช้', () => f.veh && f.veh.mode ? '' : 'เลือกรถที่ใช้']);
    if (!f.extNo && f.veh && f.veh.mode === 'own') chk.push(['#f-vplate', 'ทะเบียนรถ']);
    if (!f.extNo && f.car === 'none') chk.push(['#f-carwhy', 'เหตุผลที่ไม่เบิกค่าน้ำมัน/ค่าชาร์จ']);
    if (!f.extNo && f.car === 'ev') chk.push(['#f-pev', 'ค่าไฟชาร์จ (บาท/kWh)', (x) => Number(x) > 0 && Number(x) <= 50 ? '' : 'ใส่ค่าไฟต่อหน่วย 0.5–50 บาท']);
    f.extras.forEach((x, i) => { if (x.desc.trim() || x.amount !== '') chk.push([`#f-exd-${i}`, `รายการค่าใช้จ่ายอื่น ${i + 1}`], [`#f-exa-${i}`, `ยอดค่าใช้จ่ายอื่น ${i + 1}`, vMoney]); });
    if (f.extNo) { chk.splice(0, 3, ['#f-back', 'วันกลับ', (x) => !x ? 'ใส่วันกลับ' : x < f.backMin ? 'วันกลับต้องไม่ก่อนวันกลับเดิม' : '']); const lk = new Set(Array.from({ length: f.lockEx }, (_, i) => [`#f-exd-${i}`, `#f-exa-${i}`]).flat()); for (let i = chk.length - 1; i >= 0; i--) if (lk.has(chk[i][0])) chk.splice(i, 1); }
    if (!need(chk)) return true;
    if (f.extNo) {
      if (k.total <= f.prevTotal && f.stops.filter((x) => x.trim()).length === f.lockN && f.back === f.backMin) { toast('กรอกข้อมูลไม่ครบ: เพิ่มสถานที่ ขยายวันกลับ เพิ่มคน หรือเพิ่มค่าใช้จ่าย', 'error'); return true; }
      await busy(b, async () => {
        const form = { stops: f.stops.map((x) => x.trim()).filter(Boolean), geo: f.stops.map((x, i) => (x.trim() ? f.geo[i] || null : undefined)).filter((g) => g !== undefined), back: f.back, travelerIds: f.travelerIds, km: k.km, kmReason: f.kmManual || f.kmCalc == null ? f.kmReason : f.baseManual ? `${f.baseReason || 'ระยะเดิมแก้เอง'} · ต่อทริป: ระยะเดิม ${fmt(f.baseKm)} + ส่วนเพิ่มตามระบบ ${fmt(k.km - f.baseKm)} กม.` : '', extras: f.extras.slice(f.lockEx), ...roomsOut(f), ...hotelSkipOut(f, k), note: f.note };
        const no = f.extNo, r = await api('trvExtend', { no, form }); ST.form = null; await reloadTrv(); ST.view = isAdmin() ? 'clear' : 'home'; render(); drawDoc(no); toast(`ส่งคำขอต่อทริป ${no} แล้ว · ขอเพิ่ม ${fmt(r.amount)} บาท`);
      });
      return true;
    }
    await busy(b, async () => {
      const form = { editNo: f.editNo, staffId: f.staffId, travelerIds: f.travelerIds, title: f.title, go: f.go, back: f.back, stops: f.stops.map((x) => x.trim()).filter(Boolean), geo: f.stops.map((x, i) => (x.trim() ? f.geo[i] || null : undefined)).filter((g) => g !== undefined), km: k.km, kmReason: f.kmManual || f.kmCalc == null ? f.kmReason : '', ...roomsOut(f), ...hotelSkipOut(f, k), extras: f.extras, car: f.car || 'fuel', carWhy: f.car === 'none' ? f.carWhy : '', price: f.car === 'ev' ? f.priceEv : f.price, veh: f.veh && f.veh.mode ? { mode: f.veh.mode, id: f.veh.id, plate: f.veh.plate, prov: f.veh.prov } : null };
      const r = await api('trvSubmit', { form }); ST.form = null; await reloadTrv();
      ST.view = isAdmin() ? 'inbox' : 'home'; render(); toast(form.editNo ? `บันทึก ${r.no} แล้ว` : `ส่งคำขอ ${r.no} แล้ว · รอ admin อนุมัติ`); if (isAdmin()) drawDoc(r.no);
    });
    return true;
  }
  // รอบ 24: แก้ไข / ยกเลิกเงินทดรอง
  if (a === 'aeOpen') { ST.advForm = null; ST.advMode = 'edit'; ST.advNo = ST.openNo; drawDoc(ST.openNo); return true; }
  if (a === 'acCancelAsk') { ST.advForm = null; ST.advMode = 'cancel'; ST.advNo = ST.openNo; drawDoc(ST.openNo); setTimeout(() => $('#ac-n')?.focus(), 0); return true; }
  if (a === 'aeClose') { ST.advForm = null; ST.advMode = null; drawDoc(ST.openNo); return true; }
  if (a === 'aeAdd') { ST.advForm.items.push({ desc: '', amount: '' }); drawDoc(ST.openNo); return true; }
  if (a === 'aeDel') { ST.advForm.items.splice(Number(v), 1); drawDoc(ST.openNo); return true; }
  if (a === 'aeSave') {
    const f = ST.advForm, no = f.no;
    const items = f.items.map((i) => ({ desc: String(i.desc || '').trim(), amount: Number(i.amount) || 0 })).filter((i) => i.desc || i.amount);
    if (!String(f.title || '').trim()) { toast('กรอกข้อมูลไม่ครบ: เรื่องที่เบิก', 'error'); return true; }
    if (!items.length || items.some((i) => !i.desc || !(i.amount > 0))) { toast('กรอกข้อมูลไม่ครบ: ทุกรายการต้องมีชื่อและจำนวนเงิน', 'error'); return true; }
    await busy(b, async () => {
      const r = await api('advEdit', { no, form: { title: f.title, customer: f.customer, date: f.date, staffId: f.staffId, items }, note: f.note });
      ST.advForm = null; ST.advMode = null; await reloadTrv(); render(); drawDoc(no);
      toast(`บันทึกการแก้ไข ${no} แล้ว${r && r.batch ? ` · พิมพ์ใบเสนอ ${r.batch} ใหม่` : ''}`);
    });
    return true;
  }
  if (a === 'acCancelGo') {
    const no = ST.openNo; if (!need([['#ac-n', 'เหตุผล']])) return true;
    await busy(b, async () => {
      const r = await api('advCancel', { no, note: $('#ac-n').value });
      ST.advMode = null; await reloadTrv(); render(); drawDoc(no);
      toast(r && r.refund ? `ยกเลิกแล้ว · รอ ${(doc(no) || {}).staffName || 'ผู้รับเงิน'} คืนเงิน ${fmt(r.refund)} บาท` : 'ยกเลิกเงินทดรองแล้ว');
    });
    return true;
  }
  if (a === 'editReq') { const d = doc(ST.openNo); ST.form = newForm(d); ST.view = 'req'; closeDrawer(); render(); refreshRoute(); return true; }
  // อนุมัติ / ส่งกลับ / ไม่อนุมัติ / ยกเลิก
  if (a === 'decideAsk') {
    const lab = { return: 'เหตุผลที่ส่งกลับให้แก้', reject: 'เหตุผลที่ไม่อนุมัติ', cancel: 'เหตุผลที่ยกเลิก' }[v];
    $('#noteBox').innerHTML = `<div class="field"><label for="dn">${lab}</label><input class="inp" id="dn"></div><button class="btn ${v === 'return' ? '' : 'danger'} block" style="margin-top:6px" data-act="decide" data-v="${v}">${ms(v === 'return' ? 'undo' : 'block')}ยืนยัน${v === 'return' ? 'ส่งกลับ' : v === 'reject' ? 'ไม่อนุมัติ' : 'ยกเลิก'}</button>`;
    $('#dn').focus(); return true;
  }
  if (a === 'decide') {
    const no = ST.openNo;
    if ((v === 'return' || v === 'reject') && !need([['#dn', 'เหตุผล']])) return true;
    if (v === 'approve' && !document.querySelector('input[name="src"]:checked')) { toast('กรอกข้อมูลไม่ครบ: เลือกวิธีจ่ายเงิน (เงินสำรองจ่าย / โอน)', 'error'); return true; }
    await busy(b, async () => {
      if (v === 'cancel') await api('trvCancel', { no, note: $('#dn').value });
      else if (v === 'approve') { const src = (document.querySelector('input[name="src"]:checked') || {}).value; if (!src) { toast('เลือกวิธีจ่ายเงิน', 'error'); return; } await api('trvDecide', { no, decision: 'approve', src, split: (ST.splitDraft || {})[no] || null }); }
      else await api('trvDecide', { no, decision: v, note: $('#dn').value });
      await reloadTrv(); render(); drawDoc(no);
      toast(v === 'approve' && (doc(no) || {}).paidFrom === 'PC' ? 'อนุมัติแล้ว · เข้ารายการรอเข้าใบเสนอ CEO (CEO อนุมัติแล้วจ่ายเงินสด)' : { approve: 'อนุมัติแล้ว · เข้ารายการรอเข้าใบเสนอ CEO', return: 'ส่งกลับให้แก้แล้ว', reject: 'ไม่อนุมัติแล้ว', cancel: 'ยกเลิกแล้ว' }[v]);
    });
    return true;
  }
  // รอโอน
  if (a === 'markPaid') {
    const cf = $(`#pc-${CSS.escape(v)}`);
    if (!need([[`#pd-${CSS.escape(v)}`, 'วันที่โอน'], [`#ps-${CSS.escape(v)}`, 'สลิปการโอน', vSlip], ...(cf ? [[cf, 'ยืนยันว่าตรวจเลขบัญชีแล้ว', () => cf.checked ? '' : 'ติ๊กยืนยันก่อน']] : [])])) return true;
    await busy(b, async () => {
      const slip = await fileOf($(`#ps-${CSS.escape(v)}`)); if (!slip) { toast('แนบสลิปการโอน', 'error'); return; }
      await api('markPaid', { no: v, date: $(`#pd-${CSS.escape(v)}`).value, slip, bankConfirmed: cf ? cf.checked : false });
      await reloadTrv(); render(); toast(`บันทึกโอน ${v} แล้ว`);
    });
    return true;
  }
  if (a === 'refundOk') {
    const no = ST.openNo, how = (document.querySelector('input[name="rhow"]:checked') || {}).value || 'PC';
    if (how === 'BANK' && !need([['#r-slip', 'สลิปที่ทีมงานโอนคืน', vSlip]])) return true;
    await busy(b, async () => { const slip = how === 'BANK' ? await fileOf($('#r-slip')) : null; if (how === 'BANK' && !slip) { toast('แนบสลิป', 'error'); return; } await api('trvRefundReceived', { no, how, slip }); await reloadTrv(); render(); drawDoc(no); toast(`${no} ปิดใบแล้ว`); });
    return true;
  }
  if (a === 'delAsk') {
    const no = ST.openNo;
    await busy(b, async () => {
      const p = await api('trvDeletePreview', { no });
      $('#delBox').innerHTML = `<div style="margin-top:8px;padding:12px;border-radius:12px;background:var(--bad-bg)"><b style="color:var(--bad)">ลบ ${esc(no)} ถาวร</b><p style="margin:4px 0 8px;font-size:13px">จะลบใบนี้ พร้อมรายการเงินสำรองจ่าย ${p.pc} รายการ${p.pc ? ` (${p.pcNet > 0 ? '+' : ''}${fmt(p.pcNet)})` : ''} สมุดค่าใช้จ่าย ${p.ex} รายการ และไฟล์แนบ ${p.files} ไฟล์ · ยอดเงินสำรองจ่ายคำนวณใหม่อัตโนมัติ</p>
        <div class="field"><label for="del-no">พิมพ์เลขใบ <b>${esc(no)}</b> เพื่อยืนยัน</label><input class="inp" id="del-no" autocomplete="off"></div><button class="btn danger block" style="margin-top:8px" data-act="delGo" disabled>${ms('delete_forever')}ลบถาวร</button></div>`;
      $('#del-no').addEventListener('input', (e) => { $('[data-act="delGo"]').disabled = e.target.value.trim() !== no; }); $('#del-no').focus();
    });
    return true;
  }
  if (a === 'delGo') { const no = ST.openNo; await busy(b, async () => { await api('trvDelete', { no, phrase: $('#del-no').value }); closeDrawer(); await reloadTrv(); render(); toast(`ลบ ${no} แล้ว`, 'delete_forever'); }); return true; }
  if (a === 'pcTopup' && !need([['#pc-amt', 'จำนวนเงิน', vMoney]])) return true;
  if (a === 'pcTopup') { await busy(b, async () => { await api('pcTopup', { amount: $('#pc-amt').value, note: $('#pc-note').value }); ST.pc = null; ST.pcForm = ''; await reloadTrv(); render(); toast('บันทึกเติมเงินแล้ว'); }); return true; }
  // เคลียร์
  const k = ST.clr;
  if (a === 'stayAdd') { const d = doc(ST.clrNo); const last = k.stays[k.stays.length - 1]; const from = last ? addDays(last.to, 1) : d.go; k.stays.push({ from: from > d.back ? d.back : from, to: from > d.back ? d.back : from, rate: '' }); render(); return true; }
  if (a === 'stayDel') { k.stays.splice(+v, 1); clrUiDel('st', +v); render(); return true; }
  if (a === 'crow') { const u = ST.clrUi; if (u) { if (u.closed.has(v)) u.closed.delete(v); else u.closed.add(v); } render(); return true; }
  if (a === 'clrSum') { $('#clrCalcCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return true; }
  if (a === 'fuAdd') { const d = doc(ST.clrNo), last = k.fuels[k.fuels.length - 1]; k.fuels.push(fuelRow(last ? last.date : d.go)); render(); return true; }
  if (a === 'fuDel') { k.fuels.splice(+v, 1); clrUiDel('fu', +v); render(); return true; }
  if (a === 'adAdd') { (k.add = k.add || []).push(addRow()); render(); return true; }
  if (a === 'adDel') { k.add.splice(+v, 1); clrUiDel('ad', +v); render(); return true; }
  if (a === 'fileDel') { k.files.splice(+v, 1); render(); return true; }
  if (a === 'clrSubmit' || a === 'clrConfirm') {
    const d = doc(ST.clrNo), r = clrCalc(d, k); if (r.err) {
      // รอบ 19: เปิดรายการที่ยังไม่ครบ (ที่ยุบไว้) ให้เห็นช่องที่ต้องกรอก
      if (ST.clrUi) { const done = new Set(clrDone(d, k, r)); ST.clrUi.closed = new Set([...ST.clrUi.closed].filter((x) => done.has(x))); render(); }
      toast(`กรอกข้อมูลไม่ครบ: ${r.err}`, 'error'); if (!k.fuels && (k.fuel === '' || k.fuel == null)) need([['#c-fuel', 'ค่าน้ำมันจริง']]); return true; }
    await busy(b, async () => {
      const clr = clrPayload(k);
      if (a === 'clrSubmit') { await api('trvClearSubmit', { no: d.no, clr }); toast('ส่งเคลียร์แล้ว · รอ admin ตรวจ'); }
      else { const res = await api('trvClearConfirm', { no: d.no, clr, hotelEx: k.hotelEx, exOver: k.exOver, addOk: addOkOf(k), src: k.src }); toast(res.note || ({ closed: `${d.no} ปิดใบแล้ว`, refund: `${d.no} รอรับเงินคืน`, topup: `${d.no} รอจ่ายส่วนต่าง · เข้ารายการรอเข้าใบเสนอ CEO` }[res.status] || 'ยืนยันแล้ว')); }
      const no = d.no; ST.clr = null; await reloadTrv(); ST.view = isAdmin() ? 'clear' : 'home'; render(); drawDoc(no);
    });
    return true;
  }
  if (a === 'clrPre') {
    const d = doc(ST.clrNo), r = clrCalc(d, k); if (r.err) {
      // รอบ 19: เปิดรายการที่ยังไม่ครบ (ที่ยุบไว้) ให้เห็นช่องที่ต้องกรอก
      if (ST.clrUi) { const done = new Set(clrDone(d, k, r)); ST.clrUi.closed = new Set([...ST.clrUi.closed].filter((x) => done.has(x))); render(); }
      toast(`กรอกข้อมูลไม่ครบ: ${r.err}`, 'error'); if (!k.fuels && (k.fuel === '' || k.fuel == null)) need([['#c-fuel', 'ค่าน้ำมันจริง']]); return true; }
    await busy(b, async () => {
      const clr = clrPayload(k);
      const res = await api('trvPreClear', { no: d.no, clr, hotelEx: k.hotelEx, exOver: k.exOver, addOk: addOkOf(k) });
      const no = d.no; ST.clr = null; ST.clrPre = false; await reloadTrv(); ST.view = 'claims'; render(); drawDoc(no);
      toast(`เคลียร์ก่อนโอนแล้ว · จะโอน ${fmt(res.total)} บาท${res.batch ? ` · พิมพ์ใบเสนอ ${res.batch} ใหม่ก่อนให้ CEO เซ็น` : ''}`, 'task_alt');
    });
    return true;
  }
  if (a === 'clrReturn') {
    if (!need([['#c-ret', 'เหตุผลที่ส่งกลับ']])) return true; const note = $('#c-ret').value.trim();
    await busy(b, async () => { await api('trvClearConfirm', { no: ST.clrNo, decision: 'return', note }); ST.clr = null; await reloadTrv(); ST.view = 'clear'; render(); toast('ส่งกลับให้แก้แล้ว'); });
    return true;
  }
  return false;
}
// อัปโหลดไฟล์ทันทีที่เลือก (ใบเสร็จตอนเคลียร์)
async function uploadTo(no, file) { const data = await readFile(file); const r = await api('upload', { no, file: data }); return r.file; }
document.addEventListener('change', async (e) => {
  const el = e.target;
  try {
    if (el.id === 'f-addtrav' && el.value) { ST.form.travelerIds.push(el.value); render(); return; }
    if (el.id === 'f-staff') { ST.form.staffId = el.value; ST.form.travelerIds = ST.form.travelerIds.filter((x) => x !== el.value); render(); return; }
    if (el.dataset.fchk) { ST.form[el.dataset.fchk] = el.checked; if (el.dataset.fchk === 'kmManual') ST.form.kmAuto = false; if (el.dataset.fchk === 'kmManual' && el.checked && !ST.form.km) ST.form.km = ST.form.kmCalc; render(); return; }
    if (el.dataset.stop !== undefined) { if (!TA.picking) refreshRoute(); return; }
    if (el.id === 'f-go' || el.id === 'f-back') { (updReq(['#hotelField']), updCalc()); return; }
    if (el.dataset.ex) { updCalc(); return; }
    if (el.id === 'cf') { ST.claimF = el.value; render(); return; }
    if (el.id === 'ct') { ST.claimT = el.value; render(); return; }
    if (el.dataset.split) { const no = ST.openNo; (ST.splitDraft || (ST.splitDraft = {}))[no] = { ...(ST.splitDraft[no] || {}), [el.dataset.split]: el.value }; const d = doc(no), box = $('#splitBox'); if (d && box) box.outerHTML = splitBox(d, ST.splitOpen === no); return; } // รอบ 23
    if (el.dataset.sel !== undefined) {
      // รอบ 23: ใบแบ่งผู้รับเงิน เลือก/ไม่เลือกทั้งใบพร้อมกัน (ทุกคนเข้าใบเสนอเดียวกัน)
      const id = el.dataset.sel, sib = id.includes(':A:') ? ST.apv.wait.filter((x) => x.id.startsWith(id.split(':A:')[0] + ':A:')).map((x) => x.id) : [id];
      sib.forEach((x) => { if (el.checked) ST.unsel.delete(x); else ST.unsel.add(x); }); render(); return; }
    if (el.id === 'selAll') { ST.unsel = el.checked ? new Set() : new Set(ST.apv.wait.map((x) => x.id)); render(); return; }
    if (el.dataset.bconf !== undefined) { if (el.checked) ST.bconf.add(el.dataset.bconf); else ST.bconf.delete(el.dataset.bconf); el.closest('label').classList.remove('bad'); return; }
    if (el.dataset.keep !== undefined) { const f = document.querySelector(`[data-noteof="${CSS.escape(el.dataset.keep)}"]`); if (f) { f.hidden = el.checked; if (!el.checked) f.querySelector('input').focus(); } return; }
    if (el.id === 'rf-m' || el.id === 'rf-y') { ST.rf[el.id.slice(3)] = el.value; render(); return; }
    if (el.id && el.id.startsWith('lf-')) { ST.lf[el.id.slice(3)] = el.value; render(); return; }
    if (el.name === 'n-src') { ST.nf.src = el.value; return; }
    if (el.dataset.nf && el.tagName === 'SELECT') { ST.nf[el.dataset.nf] = el.value; return; }
    if (el.name === 'asrc') { ST.ac.src = el.value; return; }
    if (el.dataset.acn !== undefined) { ST.ac.receipts[+el.dataset.acn].noRcpt = el.checked; render(); if (el.checked) document.getElementById(`ac-w-${el.dataset.acn}`)?.focus(); return; }
    if (el.dataset.acf !== undefined && el.files[0]) { const i = +el.dataset.acf; if (!need([[el, `รูปใบเสร็จ ใบที่ ${i + 1}`, vFileOk]])) return; toast('กำลังอัปโหลดใบเสร็จ…', 'upload'); ST.ac.receipts[i].file = await uploadTo(ST.advNo, el.files[0]); render(); toast('แนบใบเสร็จแล้ว'); return; }
    if (el.dataset.ac && el.tagName === 'SELECT') { const [i, key] = el.dataset.ac.split(':'); ST.ac.receipts[+i][key] = el.value; return; }
    if (el.name === 'tsrc') { ST.clr.src = el.value; return; }
    if (el.name === 'rhow') { $('#rslipBox').hidden = el.value !== 'BANK'; return; }
    if (el.dataset.cchk) { ST.clr[el.dataset.cchk] = el.checked; render(); return; }
    if (el.dataset.xcn !== undefined) { ST.clr.ex[+el.dataset.xcn].noRcpt = el.checked; render(); return; }
    if (el.dataset.fun !== undefined) { ST.clr.fuels[+el.dataset.fun].noRcpt = el.checked; render(); return; }
    if (el.dataset.adn !== undefined) { ST.clr.add[+el.dataset.adn].noRcpt = el.checked; render(); return; }
    if (el.dataset.by) { const [kind, i] = el.dataset.by.split(':'); const arr = { fu: ST.clr.fuels, st: ST.clr.stays, xc: ST.clr.ex, ad: ST.clr.add }[kind]; if (arr && arr[+i]) arr[+i].by = el.value; updCalc(); return; }
    if (el.dataset.ado !== undefined) { ST.clr.add[+el.dataset.ado].ok = el.checked; render(); return; }
    if (el.dataset.ad && el.tagName === 'SELECT') { const [i, key] = el.dataset.ad.split(':'); ST.clr.add[+i][key] = el.value; return; }
    if ((el.dataset.fuf ?? el.dataset.adf ?? el.dataset.stf) !== undefined && el.files[0]) {
      if (!need([[el, 'ไฟล์ใบเสร็จ/สลิป', vFileOk]])) return; toast('กำลังอัปโหลด…', 'upload'); const f = await uploadTo(ST.clrNo, el.files[0]);
      if (el.dataset.fuf !== undefined) ST.clr.fuels[+el.dataset.fuf].file = f; else if (el.dataset.adf !== undefined) ST.clr.add[+el.dataset.adf].file = f; else ST.clr.stays[+el.dataset.stf].file = f;
      render(); toast('แนบแล้ว'); return; }
    if (el.dataset.xcf !== undefined && el.files[0]) { toast('กำลังอัปโหลดใบเสร็จ…', 'upload'); ST.clr.ex[+el.dataset.xcf].file = await uploadTo(ST.clrNo, el.files[0]); render(); toast('แนบใบเสร็จแล้ว'); return; }
    if (el.id === 'c-files' && el.files.length) { toast('กำลังอัปโหลด…', 'upload'); for (const fl of [...el.files].slice(0, 10)) ST.clr.files.push(await uploadTo(ST.clrNo, fl)); render(); toast(`แนบแล้ว ${ST.clr.files.length} ไฟล์`); return; }
    if (el.dataset.st || el.dataset.c || el.dataset.xc || el.dataset.fu || el.dataset.ad) { updCalc(); return; }
  } catch (x) { fail(x); render(); }
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (ST.form && el.dataset.f) { const k = el.dataset.f; ST.form[k] = el.value; if (k === 'km') ST.form.kmAuto = false; if (['km', 'rooms', 'hotelRate', 'priceEv'].includes(k)) updCalc(); return; }
  if (ST.form && el.dataset.stop !== undefined) { const i = +el.dataset.stop; ST.form.stops[i] = el.value; ST.form.geo[i] = null; ST.form.optApplied = null; el.parentElement.querySelector('.ta-ok')?.remove(); taInput(el, String(i)); return; }
  if (el.id === 'cust-q') { taInput(el, 'cust'); return; }
  if (ST.form && el.dataset.ex) { const [i, key] = el.dataset.ex.split(':'); ST.form.extras[+i][key] = el.value; if (key === 'amount') updCalc(); return; }
  if (ST.form && el.dataset.rm) { // รอบ 18: ราคาห้อง → โชว์ช่องเหตุผลเมื่อเกินเกณฑ์ · อัปเดตยอดรวมต่อคืน
    const [i, key] = el.dataset.rm.split(':'), r = ST.form.roomList[+i]; if (!r) return; r[key] = el.value;
    if (key === 'rate') { const s = set(), v = Number(el.value); $(`#f-rmwb-${i}`)?.toggleAttribute('hidden', !(v > s.hotel)); $(`#f-rmx-${i}`)?.toggleAttribute('hidden', !(v > s.hotelWarn));
      const k = calcForm(ST.form), sum = $('#rmSum'); if (sum) sum.innerHTML = `รวม <b class="num">${fmt(k.nightCap)}</b> บาท/คืน · ${k.rooms} ห้อง`; updCalc(); }
    return; }
  if (el.dataset.nf && ST.nf) { ST.nf[el.dataset.nf] = el.value; if (el.dataset.nf === 'amount') { const t = $('#nfTot'); if (t) t.textContent = fmt(Number(el.value) || 0); } return; }
  if (el.dataset.nfi && ST.nf) { const [i, key] = el.dataset.nfi.split(':'); ST.nf.items[+i][key] = el.value; const t = $('#nfTot'); if (t) t.textContent = fmt(ST.nf.items.reduce((x, y) => x + (Number(y.amount) || 0), 0)); const c = $('#nfCnt'); if (c) c.textContent = `${ST.nf.items.filter((y) => y.desc.trim() && Number(y.amount) > 0).length} รายการ`; return; }
  if (el.dataset.ac && ST.ac) { const [i, key] = el.dataset.ac.split(':'); ST.ac.receipts[+i][key] = el.value; if (key === 'amount') { const c = $('#acCalc'); if (c) c.innerHTML = advCalcHtml(doc(ST.advNo), ST.ac); const s = $('#cs-ac'); if (s) s.textContent = fmt(ST.ac.receipts.reduce((t, r) => t + (Number(r.amount) || 0), 0)); } return; }
  if (el.id === 'pc-count') { const r = $('#countRes'); if (r) { const d = el.value === '' ? null : Math.round((Number(el.value) - ST.pc.balance) * 100) / 100; r.innerHTML = d == null ? 'ใส่ยอดที่นับได้ ระบบบอกส่วนต่างให้' : d === 0 ? `<b style="color:var(--good)">ยอดตรง</b>` : `<b style="color:var(--bad)">${d > 0 ? 'เกิน' : 'ขาด'} ${fmt(Math.abs(d))} บาท</b> · ใส่เหตุผลแล้วบันทึกเพื่อปรับยอด`; } return; }
  if (el.id === 'apv-q') { ST.apvQ = el.value; const pos = el.selectionStart; render(); const n = $('#apv-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } return; }
  if (el.id === 'cq') { ST.claimQ = el.value; const pos = el.selectionStart; render(); const n = $('#cq'); n.focus(); n.setSelectionRange(pos, pos); return; }
  const k = ST.clr; if (!k) return;
  if (el.dataset.c) { k[el.dataset.c] = el.value; if (el.dataset.c !== 'note') updCalc(); return; }
  if (el.dataset.st) { const [i, key] = el.dataset.st.split(':'); k.stays[+i][key] = el.value; if (key !== 'why') { const r = clrCalc(doc(ST.clrNo), k); k.stays.forEach((_, j) => { const ov = $(`#st-ov-${j}`); if (ov) ov.hidden = !r.stayOver[j]; }); updCalc(); } return; }
  if (el.dataset.xc) { const [i, key] = el.dataset.xc.split(':'); k.ex[+i][key] = el.value; if (key === 'amount') updCalc(); return; }
  if (el.dataset.fu) { const [i, key] = el.dataset.fu.split(':'); k.fuels[+i][key] = el.value; if (key !== 'why') updCalc(); return; }
  if (el.dataset.ad) { const [i, key] = el.dataset.ad.split(':'); k.add[+i][key] = el.value; if (key === 'amount' || key === 'desc') updCalc(); }
});
/** อัปเดตเฉพาะบางส่วนของหน้า (กล่องคำนวณ ระยะทาง ฯลฯ) โดยไม่วาดฟอร์มใหม่ — ช่องที่กำลังพิมพ์ไม่หลุดโฟกัส */
function updReq(sels) {
  const html = ST.view === 'req' ? vReq() : ST.view === 'clr' ? vClr() : null; if (!html) return;
  const tmp = document.createElement('div'); tmp.innerHTML = html;
  const act = document.activeElement;
  sels.forEach((sel) => { const nws = tmp.querySelectorAll(sel), olds = $('#view').querySelectorAll(sel); olds.forEach((o, i) => { if (nws[i] && !(act && o.contains(act) && act.matches('input,select,textarea'))) o.replaceWith(nws[i]); }); });
}
function updCalc() {
  const html = ST.view === 'req' ? vReq() : ST.view === 'clr' ? vClr() : null; if (!html) return;
  const tmp = document.createElement('div'); tmp.innerHTML = html;
  const nb = tmp.querySelector('#calcBody'), ob = $('#calcBody'); if (nb && ob && nb.innerHTML !== ob.innerHTML) ob.replaceWith(nb);
  // รอบ 19: ยอดย่อยหัวหมวด + แถบสรุปมือถือ อัปเดตตามที่พิมพ์ (ไม่ render ทั้งหน้า ช่องที่กำลังพิมพ์ไม่หลุด)
  tmp.querySelectorAll('[data-live][id]').forEach((n) => { const o = document.getElementById(n.id); if (o && o.innerHTML !== n.innerHTML) o.innerHTML = n.innerHTML; });
  ['clrSubmit', 'clrConfirm'].forEach((a) => { const n = tmp.querySelector(`[data-act="${a}"]`), o = $(`#view [data-act="${a}"]`); if (n && o) o.disabled = n.disabled; });
}
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.tcard[data-act]')) { e.preventDefault(); e.target.click(); } if (e.key === 'Escape') { if (ST.ceoBack && isCeo()) ceoBackToBatch(); else closeDrawer(); } });

let cdTimer = null;
function afterRender() {
  armBack();
  waDecorate();
  genAccordion();
  // ช่องยืนยันขั้น 3: ปุ่มลบกดได้หลังพิมพ์ข้อความ + รหัสผ่าน แล้วรอ 5 วินาที
  const t = $('#cf-t'), p = $('#cf-p'), go = $('#cf-go');
  if (t && p && go) {
    const check = () => {
      const ready = t.value.trim() === CLEAR_PHRASE && p.value.length > 0;
      clearInterval(cdTimer);
      if (!ready) { go.disabled = true; go.innerHTML = `${ms('timer')}พิมพ์ข้อความและรหัสผ่านก่อน`; return; }
      let n = 5; go.disabled = true; go.innerHTML = `${ms('timer')}ลบถาวร (รอ ${n} วินาที)`;
      cdTimer = setInterval(() => { n--; if (n > 0) { go.innerHTML = `${ms('timer')}ลบถาวร (รอ ${n} วินาที)`; } else { clearInterval(cdTimer); go.disabled = false; go.innerHTML = `${ms('delete_forever')}ลบถาวร`; } }, 1000);
    };
    t.addEventListener('input', check); p.addEventListener('input', check);
  }
}

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.scope) { ST.wiz.scope = el.dataset.scope; render(); return; }
  if (el.dataset.role) {
    const id = el.dataset.role, role = el.value, m = ST.members.find((x) => x.id === id);
    api('setRole', { accountId: id, role }).then(async () => { m.role = role; m.set = true; m.isNew = false; if (id === ST.me.id) { if (!(await reloadMe())) return; } toast(`ตั้งสิทธิ์ ${m.name} เป็น ${ROLE_SHORT[role]} แล้ว`); render(); })
      .catch((x) => { fail(x); render(); });
  }
});
document.addEventListener('input', (e) => {
  const el = e.target; if (!ST.draft) return;
  if (el.dataset.setb) { ST.draft.settings[el.dataset.setb] = el.checked; render(); return; }
  if (el.dataset.set) ST.draft.settings[el.dataset.set] = el.value === '' ? '' : Number(el.value);
  else if (el.dataset.veh !== undefined && el.dataset.k) { ST.draft.vehicles[+el.dataset.veh][el.dataset.k] = el.value; }
  else if (el.dataset.cust !== undefined && el.dataset.k) { const c = ST.draft.customers[+el.dataset.cust]; c[el.dataset.k] = el.dataset.k === 'name' ? el.value : (el.value === '' ? null : Number(el.value)); }
  else if (el.dataset.home) ST.draft.home[el.dataset.home] = el.dataset.home === 'name' ? el.value : (el.value === '' ? null : Number(el.value));
  else if (el.dataset.def) ST.draft.defaults[el.dataset.def] = el.value;
  else if (el.dataset.ors) ST.draft.orsKey = el.value;
  else if (el.dataset.gm) ST.draft.gmapsKey = el.value;
});
document.addEventListener('change', (e) => { const el = e.target; if (el.dataset.def && ST.draft) ST.draft.defaults[el.dataset.def] = el.value; });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'cat-new') { e.preventDefault(); $('[data-act="catAdd"]').click(); } });

// ======================================================================
// รอบ 5: CEO อนุมัติในแอป · จอแสดงผล (TV) / Guest
// ======================================================================
function vCeoq() {
  if (!ST.apv) { loadApv(); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const wait = ST.apv.batches.filter((b) => b.status === 'ceo');
  const done = ST.apv.batches.filter((b) => b.ceoAt || b.ceoReject).slice(0, 8);
  const card = (b) => `<div class="card bcard"><div class="row"><b class="num">${b.no}</b><span class="pill p-pending">รอ CEO</span><span class="sp num" style="font-weight:700;font-size:17px">${fmt(b.total)}</span></div>${stepper(b.status)}
    <small style="color:var(--sub)">${b.items.length} รายการ · ${esc(b.createdByName || '')} สร้างเมื่อ ${dtTime(b.createdAt)}</small>
    <button class="btn pri block" style="margin-top:10px" data-act="openBatch" data-v="${b.no}">${ms('verified')}ตรวจและอนุมัติ</button></div>`;
  const row = (b) => `<button class="card bcard" style="text-align:left" data-act="openBatch" data-v="${b.no}"><div class="row"><b class="num">${b.no}</b>${b.ceoReject ? '<span class="pill p-mute">ไม่อนุมัติทั้งใบ</span>' : `<span class="pill p-closed">อนุมัติแล้ว${b.ceoApp ? ' · ผ่านแอป' : ' · เซ็นเอกสาร'}</span>`}<span class="sp num" style="font-weight:700">${fmt(b.total)}</span></div>
    <small style="color:var(--sub)">${b.ceoReject ? `${dtTime(b.ceoReject.at)} · ${esc(b.ceoReject.note)}` : `${dtTime(b.ceoAt)} · ${STAGE[b.status]}`}</small></button>`;
  return `<div class="grid g2" style="align-items:start"><div class="stack"><h3 class="sech">${ms('pending_actions')}รอ CEO อนุมัติ<span class="cnt">${wait.length}</span></h3>${wait.length ? wait.map(card).join('') : '<div class="card empty">ไม่มีใบเสนอรออนุมัติ</div>'}</div>
    <div class="stack"><h3 class="sech">${ms('history')}ตัดสินใจล่าสุด</h3>${done.length ? done.map(row).join('') : '<div class="card empty">ยังไม่มี</div>'}</div></div>`;
}

function apvWho(b, ad) {
  if (b.ceoSkip) return `<div class="banner good">${ms('bolt')}<span><b>ไม่ต้องเสนอ CEO</b> · ${b.ceoSkip.limit > 0 ? `ส่วนต่างหลังเคลียร์ไม่เกิน ${fmt(b.ceoSkip.limit)} บาทต่อใบ` : 'ตั้งค่าให้ส่วนต่างหลังเคลียร์ไม่ต้องผ่าน CEO'} (ตั้งค่าได้ที่ ตั้งค่า → ค่าทั่วไป)</span></div>`;
  if (b.ceoApp) return `<div class="banner good">${ms('verified')}<span><b>CEO อนุมัติผ่านแอป</b> · ${esc(b.ceoApp.name)} · ${dtTime(b.ceoApp.at)}<br><small>รหัสอ้างอิง ${esc(b.ceoApp.ref)} · ยืนยันตัวตนด้วยรหัสผ่าน</small></span></div>`;
  if (ad && b.status === 'ceo') return `<div class="card ceo2"><h3>${ms('alt_route')}CEO อนุมัติได้ 2 ทาง</h3>
    <div class="opt2">${ms('smartphone')}<span><b>ทาง A · CEO กดในแอป</b><small>ไม่ต้องพิมพ์ · CEO เห็นใบนี้ในเมนู "รออนุมัติ" แล้ว</small></span></div>
    <div class="opt2">${ms('print')}<span><b>ทาง B · พิมพ์ให้เซ็น แล้วแนบสแกน</b><small>พิมพ์ A4 → CEO เซ็น → แนบรูปด้านล่าง → ติ๊กรายการ → กดยืนยัน</small></span></div></div>`;
  return '';
}

/** CEO ดูรายละเอียดทีละใบ: ตัดสินในหน้านั้นเลย · ปุ่ม < > · ปิด/ย้อน/แตะพื้นหลัง = กลับใบเสนอ (ไม่หลุด) */
const ceoNavList = (b) => b.items.filter((x) => x.ref);
function ceoOpen(ref, replace) {
  const no = ST.openBatch || ST.ceoBack; const b = ST.apv && ST.apv.batches.find((x) => x.no === no); if (!b) return;
  const L = ceoNavList(b), i = L.findIndex((x) => x.ref === ref); if (i < 0) return;
  drawDoc(ref); ST.ceoBack = no; ST.ceoRef = ref; ST.openBatch = no;
  const x = L[i], S = ceoState(b), d = S.dec[x.id] || '';
  const dh = $('#drawer .dh'); if (!dh) return;
  dh.outerHTML = `<div class="dh ceodh"><button class="btn sm ghost" data-act="ceoBack" aria-label="กลับไปใบเสนอ ${esc(no)}">${ms('arrow_back')}</button>
    <div class="ceodh-t"><b>ใบที่ ${i + 1} / ${L.length}</b><small class="num">${esc(x.ref)} · ${esc(no)}${d ? ` · <span class="${d === 'ok' ? 'okt' : 'not'}">${d === 'ok' ? 'อนุมัติแล้ว' : 'ไม่อนุมัติ'}</span>` : ''}</small></div>
    <button class="btn sm ghost" data-act="ceoNav" data-v="${i - 1}" ${i ? '' : 'disabled'} aria-label="ใบก่อนหน้า">${ms('chevron_left')}</button><button class="btn sm ghost" data-act="ceoNav" data-v="${i + 1}" ${i < L.length - 1 ? '' : 'disabled'} aria-label="ใบถัดไป">${ms('chevron_right')}</button></div>`;
  $('#drawer .df')?.remove();
  $('#drawer').insertAdjacentHTML('beforeend', `<div class="df ceodock">
    ${d === 'no' ? `<div class="field" style="margin:0"><label for="cdn">เหตุผล / สิ่งที่ให้แก้ (บังคับ)</label><input class="inp" id="cdn" data-cnote="${esc(x.id)}" maxlength="200" value="${esc(S.notes[x.id] || '')}" placeholder="เช่น ขอใบเสนอราคาเปรียบเทียบ"></div>` : ''}
    <div class="two"><button class="btn cno ${d === 'no' ? 'on' : ''}" data-act="ceoDec" data-v="${esc(x.id)}" data-k="no" aria-pressed="${d === 'no'}">${ms(d === 'no' ? 'cancel' : 'close')}ไม่อนุมัติ</button><button class="btn cok ${d === 'ok' ? 'on' : ''}" data-act="ceoDec" data-v="${esc(x.id)}" data-k="ok" aria-pressed="${d === 'ok'}">${ms('check')}${d === 'ok' ? 'อนุมัติแล้ว' : 'อนุมัติใบนี้'}</button></div>
    ${d === 'no' ? `<button class="btn pri block" data-act="ceoDecNext" data-v="${esc(x.id)}">${ms('arrow_forward')}บันทึก · ไปใบถัดไป</button>` : ''}
    <small class="ceohint">ตัดสินแล้วไปใบถัดไปอัตโนมัติ · ยังไม่ส่งจริงจนกด "ยืนยัน" ที่หน้าใบเสนอ</small></div>`);
  $('#drawer .db') && ($('#drawer .db').scrollTop = 0);
}
/** ไปใบถัดไปที่ยังไม่ตัดสิน · ครบแล้วกลับหน้าใบเสนอ (เห็นสรุป + ปุ่มยืนยัน) */
function ceoAdvance(b, fromId) {
  const S = ceoState(b), L = ceoNavList(b), i = L.findIndex((x) => x.id === fromId);
  const nxt = [...L.slice(i + 1), ...L.slice(0, Math.max(0, i))].find((x) => !S.dec[x.id]);
  if (nxt) { ceoOpen(nxt.ref, true); return; }
  ceoBackToBatch();
  if (b.items.every((x) => S.dec[x.id])) toast('ตัดสินครบทุกรายการแล้ว · ตรวจแล้วกดยืนยัน', 'task_alt');
  else setTimeout(() => document.querySelector('.ceoit:not(.kept):not(.dropped)')?.scrollIntoView({ block: 'center' }), 80);
}
function ceoBackToBatch() {
  const no = ST.ceoBack; if (!no) return; ST.ceoBack = null; ST.ceoRef = null;
  drawBatch(no);
}
/** รอบ 12b: ปุ่ม Back ของมือถือ/เบราว์เซอร์ = ย้อนในแอป (ปิดหน้าต่างที่เปิดอยู่ → กลับหน้าก่อนหน้า)
 * วางประวัติ "กันชน" ไว้ 1 ชั้น · กด Back ที่หน้าแรก 2 ครั้งติด = ออกจากแอป */
function appBack() {
  const sh = $('#psh'); if (sh) { const x = $('#psh-x', sh); if (x) x.click(); else sh.remove(); return true; }
  const pv = $('#printv'); if (pv && pv.classList.contains('on')) { pv.classList.remove('on'); return true; }
  if (ST.ceoBack) { ceoBackToBatch(); return true; }
  const dr = $('#drawer'); if (dr && dr.classList.contains('on')) { closeDrawer(); return true; }
  const st = ST.navStack || []; while (st.length && st[st.length - 1] === ST.view) st.pop();
  if (st.length) { ST.navBack = true; ST.view = st.pop(); render(); const v = $('#view'); if (v) v.scrollTop = 0; return true; }
  if (ST.view !== 'home') { ST.navBack = true; ST.view = 'home'; render(); return true; }
  return false;
}
function armBack() { try { if (!(history.state && history.state.c2top)) history.pushState({ c2top: 1 }, ''); } catch (e) { /* ไม่เป็นไร */ } }
window.addEventListener('popstate', () => {
  if (!ST.me) return;
  if (ST.exitArmed) { ST.exitArmed = false; try { history.back(); } catch (e) { /* ออกไม่ได้ก็อยู่ต่อ */ } return; }
  if (appBack()) { armBack(); return; }
  ST.exitArmed = true; armBack(); toast('กดย้อนกลับอีกครั้งเพื่อออกจากแอป', 'logout');
  setTimeout(() => { ST.exitArmed = false; }, 2500);
});
function addBackBar(no) {
  const dh = $('#drawer .dh'); if (!dh) return;
  dh.insertAdjacentHTML('beforebegin', `<button class="ceoback" data-act="ceoBack">${ms('arrow_back')}กลับไปใบเสนอ <span class="num">${esc(no)}</span> (ตัดสินต่อ)</button>`);
}
document.addEventListener('input', (e) => { const id = e.target.dataset && e.target.dataset.cnote; if (id && ST.ceoDec) ST.ceoDec.notes[id] = e.target.value; });
// รอบ 24: ฟอร์มแก้ไขเงินทดรอง
document.addEventListener('input', (e) => {
  const f = ST.advForm, ds = e.target.dataset || {}; if (!f || (!ds.ae && !ds.aei)) return;
  if (ds.ae) f[ds.ae] = e.target.value;
  else { const [i, k] = ds.aei.split(':'); if (f.items[i]) f.items[i][k] = e.target.value; }
  const d = doc(f.no), tot = f.items.reduce((t, i) => t + (Number(i.amount) || 0), 0), el = $('#aeTot');
  if (el && d) el.innerHTML = `รวม <b class="num">${fmt(tot)}</b> บาท${d.status === 'open' && Math.abs(tot - d.requested) > 0.004 ? ` · <span style="color:var(--bad)">ต้องเท่ากับ ${fmt(d.requested)}</span>` : ''}`;
}, true);
function ceoState(b) {
  if (!ST.ceoDec || ST.ceoDec.no !== b.no) ST.ceoDec = { no: b.no, dec: {}, notes: {} };
  return ST.ceoDec;
}
function drawCeo(b) {
  ST.ceoBack = null; const S = ceoState(b);
  const item = (x, i) => { const d = S.dec[x.id] || '', canView = !!x.ref;
    return `<div class="ceoit ${d === 'no' ? 'dropped' : d === 'ok' ? 'kept' : ''}" data-ci="${esc(x.id)}">
      <div class="ceoit-h"><span class="ceono num">${i + 1}</span><span style="flex:1;min-width:0">${x.type && x.type !== 'PC' ? tpill(x.type) + ' ' : ''}<b>${esc(x.title)}</b>${preNote(x)}
        <small>${esc(kindLabel(x))}${x.ref ? ` · <span class="num">${esc(x.ref)}</span>` : ''} · ${esc(x.payee)}${x.via === 'PC' ? ' · <span class="pill p-cash">เงินสำรองจ่าย</span>' : x.external ? ' · ตามใบแจ้งหนี้' : x.bank ? ` · ${esc(x.bank.bank)} <span class="num">${esc(x.bank.no)}</span>` : ''}</small></span><b class="num amt">${fmt(x.amount)}</b></div>
      ${canView ? `<button class="btn sm viewbtn" data-act="ceoView" data-v="${esc(x.ref)}">${ms('visibility')}ดูรายละเอียด · ตัดสินในหน้านั้นได้</button>` : `<button class="btn sm viewbtn" data-act="apvPrint" data-v="${b.no}">${ms('description')}ดูรายละเอียด (ใบเสนอ A4 หน้า 2)</button>`}
      <div class="seg" role="group" aria-label="การตัดสินใจ ${esc(x.title)}"><button class="ok ${d === 'ok' ? 'on' : ''}" data-act="ceoTog" data-v="${esc(x.id)}" data-k="ok" aria-pressed="${d === 'ok'}">${ms(d === 'ok' ? 'check_circle' : 'check')}อนุมัติ</button><button class="no ${d === 'no' ? 'on' : ''}" data-act="ceoTog" data-v="${esc(x.id)}" data-k="no" aria-pressed="${d === 'no'}">${ms(d === 'no' ? 'cancel' : 'close')}ไม่อนุมัติ/ให้แก้</button></div>
      <div class="field cnote" ${d === 'no' ? '' : 'hidden'}><label for="cn-${i}">เหตุผล / สิ่งที่ให้แก้</label><input class="inp" id="cn-${i}" data-cnote="${esc(x.id)}" maxlength="200" value="${esc(S.notes[x.id] || '')}" placeholder="เช่น ขอใบเสนอราคาเปรียบเทียบ"></div></div>`; };
  openDrawer(`<div class="dh"><div><div style="display:flex;gap:8px;align-items:center"><span class="tpill t-PC">APV</span><span class="pill p-pending">รอ CEO อนุมัติ</span></div><h2 class="num">${b.no}</h2></div><button class="btn sm ghost x" data-act="closeDrawer" aria-label="ปิด">${ms('close')}</button></div>
    <div class="db">${stepper(b.status)}
      <div class="money3" style="grid-template-columns:1fr"><div class="hl"><small>ยอดรวม ${b.items.length} รายการ · เสนอโดย ${esc(b.createdByName || '')}</small><b>${fmt(b.total)}</b><small>(${bahtText(b.total)})</small></div></div>
      <div class="ceobar"><button class="btn sm" data-act="ceoAll" data-v="ok">${ms('done_all')}อนุมัติทุกรายการ</button><button class="btn sm" data-act="apvPrint" data-v="${b.no}">${ms('description')}ใบเสนอ A4</button></div>
      <div id="ceoDone"></div><div class="card"><h3>${ms('rule')}ตัดสินทีละรายการ<span class="r" id="ceoProg"></span></h3>${b.items.map(item).join('')}</div>
    </div><div class="df"><div class="ceosum" id="ceoSum"></div><button class="btn pri block" data-act="ceoApprove" id="ceoOk">${ms('verified')}ยืนยันผลการอนุมัติ</button><button class="btn dout block" data-act="ceoRejectAsk">${ms('block')}ไม่อนุมัติทั้งใบ</button></div>`);
  ceoSum(b);
}
function ceoSum(b) {
  b = b || (ST.apv && ST.apv.batches.find((x) => x.no === ST.openBatch)); if (!b || !$('#ceoSum')) return;
  const S = ceoState(b), ok = b.items.filter((x) => S.dec[x.id] === 'ok'), no = b.items.filter((x) => S.dec[x.id] === 'no'), left = b.items.length - ok.length - no.length;
  const amt = ok.reduce((t, x) => t + x.amount, 0);
  $('#ceoProg').textContent = `ตัดสินแล้ว ${ok.length + no.length}/${b.items.length}`;
  if ($('#ceoDone')) $('#ceoDone').innerHTML = left ? '' : `<div class="banner good">${ms('task_alt')}<span>ตัดสินครบ ${b.items.length} รายการแล้ว · อนุมัติ ${ok.length}${no.length ? ` · ไม่อนุมัติ ${no.length}` : ''} · ตรวจอีกครั้งแล้วกด <b>ยืนยัน</b> ด้านล่าง</span></div>`;
  $('#ceoSum').innerHTML = `<span>${left ? `<b style="color:var(--warn)">ยังไม่ได้ตัดสิน ${left} รายการ</b>` : `อนุมัติ <b>${ok.length}</b>${no.length ? ` · ไม่อนุมัติ <b>${no.length}</b>` : ''}`}</span><b class="num">${fmt(amt)} บาท</b>`;
  const btn = $('#ceoOk');
  btn.innerHTML = left ? `${ms('pending')}ตัดสินให้ครบทุกรายการก่อน (เหลือ ${left})` : ok.length ? `${ms('verified')}ยืนยันอนุมัติ ${ok.length} รายการ · ${fmt(amt)} บาท` : `${ms('block')}ไม่มีรายการที่อนุมัติ · ใช้ "ไม่อนุมัติทั้งใบ"`;
  btn.classList.toggle('wait', !!left || !ok.length);
}

/** แผ่นยืนยันรหัสผ่าน (ใช้แทนลายเซ็น) — run(password, reason) โยน error = แสดงในแผ่น ไม่ปิด */
function pwSheet(o, run) {
  $('#psh')?.remove();
  const bio = !o.noBio && waReady(), w = document.createElement('div'); w.id = 'psh'; w.className = 'psh-wrap';
  w.innerHTML = `<div class="psh" role="dialog" aria-modal="true" aria-labelledby="psh-t"><b id="psh-t">${esc(o.title)}</b><p>${o.desc}</p>
    ${o.reason ? `<div class="field"><label for="psh-r">${esc(o.reason)}</label><textarea class="inp" id="psh-r" rows="2" maxlength="200"></textarea></div>` : ''}
    ${bio ? `<button class="btn ${o.danger ? 'danger' : 'pri'} block bio" id="psh-bio">${ms('fingerprint')}ยืนยันด้วย ${WA_NAME}</button><div class="psh-or"><span>หรือใช้รหัสผ่าน</span></div>` : ''}
    <div class="field"><label for="psh-pw">รหัสผ่าน C2-Calendar ของคุณ</label><input class="inp" id="psh-pw" type="password" autocomplete="current-password"></div>
    <div class="err" id="psh-err" role="alert"></div>
    <button class="btn ${bio ? '' : o.danger ? 'danger' : 'pri'} block" id="psh-ok" style="height:44px">${ms(o.icon || 'draw')}${esc(o.btn)}${bio ? 'ด้วยรหัสผ่าน' : ''}</button><button class="btn ghost block" id="psh-x">ยกเลิก</button></div>`;
  document.body.appendChild(w);
  const close = () => { w.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc_);
  w.addEventListener('click', (e) => { if (e.target === w) close(); });
  $('#psh-x', w).onclick = close;
  const reason = () => { const r = o.reason ? $('#psh-r', w).value.trim() : ''; if (o.reason && !r) { $('#psh-err', w).textContent = `กรอก${o.reason}`; $('#psh-r', w).focus(); return null; } return r; };
  const go = async () => {
    const r = reason(); if (r === null) return; const pw = $('#psh-pw', w).value;
    if (!pw) { $('#psh-err', w).textContent = 'ใส่รหัสผ่านเพื่อยืนยัน'; $('#psh-pw', w).focus(); return; }
    await busy($('#psh-ok', w), async () => { try { await run(pw, r, null); close(); } catch (e) { $('#psh-err', w).textContent = errMsg(e); $('#psh-pw', w).value = ''; $('#psh-pw', w).focus(); } });
  };
  $('#psh-ok', w).onclick = go;
  $('#psh-pw', w).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  if (bio) {
    let opt = waPrefetch();
    $('#psh-bio', w).onclick = async () => {
      const r = reason(); if (r === null) return; $('#psh-err', w).textContent = '';
      await busy($('#psh-bio', w), async () => {
        try { const wa = await waAssert(opt); await run('', r, wa); close(); }
        catch (e) { opt = waPrefetch(); $('#psh-err', w).textContent = e && e.name === 'NotAllowedError' ? `ยกเลิก ${WA_NAME} หรือหมดเวลา · กดใหม่ หรือใช้รหัสผ่าน` : errMsg(e); }
      });
    };
    if (o.reason) $('#psh-r', w).focus();
  } else (o.reason ? $('#psh-r', w) : $('#psh-pw', w)).focus();
}

// ----- Face ID / สแกนนิ้ว (WebAuthn passkey) -----
const WA_NAME = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 'Face ID / Touch ID' : 'สแกนนิ้ว / ใบหน้า';
const wab64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const waBuf = (s) => { const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)); return Uint8Array.from(b, (ch) => ch.charCodeAt(0)); };
async function waInit() {
  ST.waAvail = false; ST.waKeys = [];
  try { ST.waAvail = !!(window.PublicKeyCredential && window.isSecureContext && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { ST.waAvail = false; }
  if (!ST.me || ['none', 'guest'].includes(ST.me.role)) return;
  try { ST.waKeys = (await api('waList')).list; } catch (e) { ST.waKeys = []; }
}
const waReady = () => !!(ST.waAvail && (ST.waKeys || []).some((k) => k.rpId === location.hostname));
let waPre = null;
function waPrefetch() { waPre = { at: Date.now(), p: api('waAuthOptions', { rpId: location.hostname }) }; waPre.p.catch(() => {}); return waPre; }
async function waAssert(pre) {
  pre = pre && Date.now() - pre.at < 150000 ? pre : waPrefetch();
  const o = await pre.p; if (o.none) throw new Error(`เครื่องนี้ยังไม่ได้เปิดใช้ ${WA_NAME} · เปิดได้ที่หน้าโปรไฟล์`);
  const cred = await navigator.credentials.get({ publicKey: { challenge: waBuf(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: 'required', allowCredentials: o.allowCredentials.map((c) => ({ type: 'public-key', id: waBuf(c.id) })) } });
  const r = cred.response;
  return { id: cred.id, clientDataJSON: wab64(r.clientDataJSON), authenticatorData: wab64(r.authenticatorData), signature: wab64(r.signature) };
}
function waDeviceLabel() {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'มือถือ Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'คอม Windows' : 'อุปกรณ์';
}
function waCard() {
  const me = ST.me; if (!me || ['none', 'guest'].includes(me.role)) return '';
  const L = ST.waKeys || [], here = L.filter((k) => k.rpId === location.hostname);
  const row = (k) => `<div class="drow"><span class="dic">${ms('fingerprint')}</span><span style="flex:1;min-width:0"><b>${esc(k.label)}</b><small>เปิดใช้ ${dtTime(k.createdAt)}${k.lastUsed ? ` · ใช้ล่าสุด ${dtTime(k.lastUsed)}` : ''}</small></span><button class="btn sm dout" data-act="waRemove" data-v="${k.id}">${ST.waAsk === k.id ? 'ยืนยันลบ' : 'ลบ'}</button></div>`;
  return `<div class="card"><h3>${ms('fingerprint')}ยืนยันด้วย ${WA_NAME}</h3>
    <p style="margin:0 0 10px;color:var(--sub);font-size:13px">ใช้แทนการพิมพ์รหัสผ่านตอนอนุมัติ/ยืนยันงานสำคัญ · ข้อมูลใบหน้า/ลายนิ้วมืออยู่ในเครื่องเท่านั้น ไม่ถูกส่งออก</p>
    ${here.length ? here.map(row).join('') : '<div class="empty" style="padding:10px">ยังไม่ได้เปิดใช้</div>'}
    ${ST.waAvail ? `<button class="btn ${here.length ? '' : 'pri'} block" style="margin-top:10px" data-act="waAdd">${ms('add')}${here.length ? 'เพิ่มเครื่องนี้อีกครั้ง' : `เปิดใช้ ${WA_NAME} บนเครื่องนี้`}</button>` : `<p class="formula" style="margin:8px 0 0">${ms('info', 'style="font-size:15px;vertical-align:-3px"')} เครื่อง/เบราว์เซอร์นี้ยังไม่รองรับ · ใช้ได้บน iPhone (iOS 16+) และ Android ที่ตั้งสแกนนิ้ว/ใบหน้าไว้ · ถ้าเปิดผ่าน Google Sites ให้เปิดเป็นแอปแยก</p>`}</div>`;
}
async function waAddFlow() {
  pwSheet({ title: `เปิดใช้ ${WA_NAME}`, desc: `ขั้น 1/2 · ยืนยันรหัสผ่านหนึ่งครั้ง`, btn: 'ยืนยันรหัสผ่าน', icon: 'lock_open', noBio: true },
    async (password) => { const o = await api('waRegOptions', { rpId: location.hostname, password }); setTimeout(() => waScanSheet(o), 0); });
}
/** ขั้น 2: ปุ่มที่ผู้ใช้แตะเอง แล้วเรียก Face ID ทันที (Safari ต้องเรียกจากการแตะโดยตรง) */
function waScanSheet(o) {
  $('#psh')?.remove();
  const w = document.createElement('div'); w.id = 'psh'; w.className = 'psh-wrap';
  w.innerHTML = `<div class="psh" role="dialog" aria-modal="true" aria-labelledby="psh-t"><b id="psh-t">เปิดใช้ ${WA_NAME}</b><p>ขั้น 2/2 · แตะปุ่มด้านล่าง แล้วสแกน ${WA_NAME} เพื่อผูกเครื่องนี้กับบัญชีของคุณ</p>
    <button class="btn pri block bio" id="psh-bio">${ms('fingerprint')}แตะเพื่อสแกน ${WA_NAME}</button><div class="err" id="psh-err" role="alert"></div><button class="btn ghost block" id="psh-x">ยกเลิก</button></div>`;
  document.body.appendChild(w);
  const close = () => w.remove(); $('#psh-x', w).onclick = close;
  $('#psh-bio', w).onclick = async () => {
    const b = $('#psh-bio', w); let cred;
    try { cred = await navigator.credentials.create({ publicKey: { ...o, challenge: waBuf(o.challenge), user: { ...o.user, id: waBuf(o.user.id) }, excludeCredentials: o.excludeCredentials.map((c) => ({ type: 'public-key', id: waBuf(c.id) })) } }); }
    catch (e) { $('#psh-err', w).textContent = e && e.name === 'InvalidStateError' ? 'เครื่องนี้เปิดใช้ไว้แล้ว' : e && e.name === 'NotAllowedError' ? `ยกเลิก ${WA_NAME} หรือหมดเวลา · แตะใหม่อีกครั้ง` : errMsg(e); return; }
    await busy(b, async () => {
      try { const r = cred.response; await api('waRegister', { cred: { id: cred.id, clientDataJSON: wab64(r.clientDataJSON), attestationObject: wab64(r.attestationObject) }, label: waDeviceLabel() });
        close(); await waInit(); render(); toast(`เปิดใช้ ${WA_NAME} แล้ว`, 'fingerprint'); }
      catch (e) { $('#psh-err', w).textContent = `${errMsg(e)} · ถ้าหมดเวลา ให้กดยกเลิกแล้วเริ่มใหม่`; }
    });
  };
}
// ช่องรหัสผ่านในหน้าอื่น (แก้เลขบัญชี ส่งต่อสิทธิ์ ล้างข้อมูล ปิดโหมดทดลอง): เพิ่มปุ่มยืนยันด้วย Face ID
const WA_FIELDS = ['bk-pw', 'ho-pw', 'cf-p', 'te-pw'];
function waDecorate() {
  if (!waReady()) return;
  WA_FIELDS.forEach((id) => { const el = document.getElementById(id); if (!el || el.dataset.wa) return; el.dataset.wa = '1';
    el.insertAdjacentHTML('afterend', `<button type="button" class="btn sm wabtn" data-act="waInline" data-v="${id}">${ms('fingerprint')}ใช้ ${WA_NAME} แทน</button>`);
    if (!waPre || Date.now() - waPre.at > 120000) waPrefetch(); });
}
// ----- ตั้งค่า → จอแสดงผล -----
async function loadDisp() { try { ST.disp = await api('dispList'); } catch (e) { fail(e); ST.disp = { list: [], now: Date.now() }; } render(); }
function vDisplays() {
  if (!ST.disp) { loadDisp(); return `<div class="loading" style="padding:40px"><div class="spin"></div></div>`; }
  const L = ST.disp.list, now = Date.now();
  const on = (x) => x.lastSeen && now - Date.parse(x.lastSeen) < 7 * 60000;
  const row = (x) => `<div class="drow"><span class="dic">${ms('tv')}</span><span style="flex:1;min-width:0"><b>${esc(x.name)}</b>
      <small>${on(x) ? '<span class="pill p-closed">ออนไลน์</span>' : '<span class="pill p-mute">ออฟไลน์</span>'} ${x.lastSeen ? `${on(x) ? 'อัปเดตล่าสุด' : 'เห็นล่าสุด'} ${dtTime(x.lastSeen)}` : 'ยังไม่เคยเชื่อมต่อ'}</small><small>จับคู่ ${dtTime(x.createdAt)} โดย ${esc(x.byName)}</small></span>
      <button class="btn sm dout" data-act="dispRevoke" data-v="${x.id}">${ST.dispAsk === x.id ? 'ยืนยันยกเลิก' : 'ยกเลิกจอ'}</button></div>`;
  return `<div class="grid g2" style="align-items:start"><div class="card"><h3>${ms('add_to_queue')}เพิ่มจอใหม่</h3>
      <ol class="steps-l"><li>เปิด C2-Pay บนทีวี กด <b>"ใช้เป็นจอแสดงผล (TV)"</b></li><li>พิมพ์รหัส 6 หลักที่ขึ้นบนทีวี แล้วตั้งชื่อจอ</li></ol>
      <div class="fgrid" style="grid-template-columns:1fr"><div class="field"><label for="dp-code">รหัส 6 หลักที่ขึ้นบนทีวี</label><input class="inp otp" id="dp-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000"></div>
      <div class="field"><label for="dp-name">ตั้งชื่อจอ</label><input class="inp" id="dp-name" maxlength="40" placeholder="เช่น ทีวีห้องประชุม"></div></div>
      <button class="btn pri block" style="margin-top:10px" data-act="dispPair">${ms('link')}จับคู่จอนี้</button>
      <p class="formula" style="margin:8px 0 0">${ms('lock', 'style="font-size:15px;vertical-align:-3px"')} จอแสดงผลดูได้แค่หน้าสรุป ไม่เห็นเลขบัญชีหรือไฟล์แนบ และทำรายการอะไรไม่ได้ · ไม่ต้องสร้างบัญชีใน C2-Calendar</p></div>
    <div class="stack"><div class="card"><h3>${ms('tv')}จอที่จับคู่แล้ว<span class="r">${L.length} จอ</span></h3>${L.length ? L.map(row).join('') : '<div class="empty" style="padding:14px">ยังไม่มีจอ</div>'}</div>
      <button class="btn block" data-act="tvView">${ms('open_in_full')}ดูตัวอย่างหน้าจอสรุป</button></div></div>`;
}

async function r5Click(a, v, b) {
  if (a === 'ceoTog' || a === 'ceoAll') {
    const bt = ST.apv && ST.apv.batches.find((x) => x.no === ST.openBatch); if (!bt) return true;
    const S = ceoState(bt);
    if (a === 'ceoAll') bt.items.forEach((x) => { S.dec[x.id] = 'ok'; });
    else S.dec[v] = b.dataset.k;
    document.querySelectorAll('.ceoit').forEach((it) => {
      const d = S.dec[it.dataset.ci] || '';
      it.classList.toggle('kept', d === 'ok'); it.classList.toggle('dropped', d === 'no');
      it.querySelectorAll('.seg button').forEach((x) => { const o = x.dataset.k === d; x.classList.toggle('on', o); x.setAttribute('aria-pressed', String(o)); x.querySelector('.ms').textContent = x.dataset.k === 'ok' ? (o ? 'check_circle' : 'check') : (o ? 'cancel' : 'close'); });
      const f = it.querySelector('.cnote'); const wasHidden = f.hidden; f.hidden = d !== 'no'; if (a === 'ceoTog' && it.dataset.ci === v && d === 'no' && wasHidden) f.querySelector('input').focus();
    });
    ceoSum(bt); return true;
  }
  if (a === 'ceoView') {
    if (!ST.trv) { await busy(b, async () => { ST.trv = await api('trvList'); }); }
    if (!doc(v)) { toast('ไม่พบใบนี้ · กดโหลดใหม่', 'error'); return true; }
    ceoOpen(v); return true;
  }
  if (a === 'ceoBack') { ceoBackToBatch(); return true; }
  if (a === 'ceoNav') { const bt = ST.apv.batches.find((x) => x.no === ST.ceoBack); const L = bt ? ceoNavList(bt) : []; if (L[+v]) ceoOpen(L[+v].ref, true); return true; }
  if (a === 'ceoDec' || a === 'ceoDecNext') {
    const bt = ST.apv.batches.find((x) => x.no === ST.ceoBack); if (!bt) return true; const S = ceoState(bt);
    if (a === 'ceoDec') { S.dec[v] = b.dataset.k; if (b.dataset.k === 'no') { ceoOpen(ST.ceoRef, true); setTimeout(() => $('#cdn')?.focus(), 60); return true; } }
    else if (!String(S.notes[v] || '').trim()) { need([['#cdn', 'เหตุผลที่ไม่อนุมัติ']]); return true; }
    ceoAdvance(bt, v); return true;
  }
  if (a === 'ceoApprove') {
    const bt = ST.apv.batches.find((x) => x.no === ST.openBatch); if (!bt) return true;
    const S = ceoState(bt), left = bt.items.filter((x) => !S.dec[x.id]);
    if (left.length) { toast(`ยังไม่ได้ตัดสิน ${left.length} รายการ · กด "อนุมัติ" หรือ "ไม่อนุมัติ" ให้ครบ`, 'error'); const el = document.querySelector(`.ceoit[data-ci="${CSS.escape(left[0].id)}"]`); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200); } return true; }
    const keep = bt.items.filter((x) => S.dec[x.id] === 'ok').map((x) => x.id);
    if (!keep.length) { toast('ไม่มีรายการที่อนุมัติ · ถ้าไม่อนุมัติทั้งใบ กด "ไม่อนุมัติทั้งใบ"', 'error'); return true; }
    const notes = {}, chk = [];
    document.querySelectorAll('[data-cnote]').forEach((el) => { if (S.dec[el.dataset.cnote] === 'no') { notes[el.dataset.cnote] = el.value.trim(); chk.push([el, 'เหตุผลที่ไม่อนุมัติ']); } });
    if (chk.length && !need(chk)) return true;
    const amt = bt.items.filter((x) => keep.includes(x.id)).reduce((t, x) => t + x.amount, 0), nNo = bt.items.length - keep.length;
    pwSheet({ title: 'ยืนยันการอนุมัติ', desc: `อนุมัติ <b>${keep.length}</b> รายการ <b class="num">${fmt(amt)}</b> บาท${nNo ? ` · ไม่อนุมัติ ${nNo} รายการ (กลับไปให้ Admin แก้)` : ''}<br>การกดยืนยันมีผลแทนลายเซ็นบนใบเสนอ`, btn: 'ยืนยันและลงนามอิเล็กทรอนิกส์', icon: 'draw' },
      async (password, _r, webauthn) => { const r = await api('apvCeoApp', { no: bt.no, keep, notes, password, ...(webauthn ? { webauthn } : {}) }); ST.ceoDec = null; await loadApv(); drawBatch(bt.no); toast(`อนุมัติ ${bt.no} แล้ว · ${r.kept} รายการ${r.dropped ? ` · ${r.dropped} รายการกลับไปรอ` : ''}`, 'verified'); });
    return true;
  }
  if (a === 'ceoRejectAsk') {
    const no = ST.openBatch;
    pwSheet({ title: 'ไม่อนุมัติทั้งใบ', desc: `ใบเสนอ <b class="num">${esc(no)}</b> จะถูกยกเลิก ทุกรายการกลับไปรอเข้าใบเสนอใหม่ พร้อมเหตุผลของคุณให้ Admin เห็น`, reason: 'เหตุผลที่ไม่อนุมัติ', btn: 'ยืนยันไม่อนุมัติทั้งใบ', icon: 'block', danger: true },
      async (password, note, webauthn) => { await api('apvCeoReject', { no, note, password, ...(webauthn ? { webauthn } : {}) }); ST.ceoDec = null; await loadApv(); closeDrawer(); render(); toast(`ไม่อนุมัติ ${no} แล้ว · รายการกลับไปรอ`, 'block'); });
    return true;
  }
  if (a === 'dispPair') {
    const code = $('#dp-code').value.replace(/\D/g, '');
    if (!need([['#dp-code', 'รหัส 6 หลัก', () => code.length === 6 ? '' : 'รหัสต้องเป็นตัวเลข 6 หลัก'], ['#dp-name', 'ชื่อจอ']])) return true;
    await busy(b, async () => { const r = await api('dispPair', { code, name: $('#dp-name').value.trim() }); ST.disp = null; render(); toast(`จับคู่ "${r.name}" แล้ว · ทีวีจะเปลี่ยนเป็นหน้าสรุปในไม่กี่วินาที`, 'tv'); });
    return true;
  }
  if (a === 'dispRevoke') {
    if (ST.dispAsk !== v) { ST.dispAsk = v; render(); return true; }
    await busy(b, async () => { await api('dispRevoke', { id: v }); ST.dispAsk = null; ST.disp = null; render(); toast('ยกเลิกจอแล้ว · ทีวีจะกลับไปหน้าเข้าสู่ระบบในรอบอัปเดตถัดไป', 'tv_off'); });
    return true;
  }
  if (a === 'tvView') { closeDrawer(); startTV('preview'); return true; }
  if (a === 'setTheme') { setTheme(v); render(); return true; }
  if (a === 'waAdd') { waAddFlow(); return true; }
  if (a === 'waRemove') { if (ST.waAsk !== v) { ST.waAsk = v; render(); return true; } await busy(b, async () => { await api('waRemove', { id: v }); ST.waAsk = null; await waInit(); render(); toast('ลบเครื่องแล้ว'); }); return true; }
  if (a === 'waInline') {
    const el = document.getElementById(v); if (!el) return true;
    await busy(b, async () => {
      try { ST.waNext = await waAssert(waPre); el.value = '••••••••'; el.readOnly = true; el.dispatchEvent(new Event('input', { bubbles: true })); b.outerHTML = `<span class="wadone">${ms('verified_user')}ยืนยันด้วย ${WA_NAME} แล้ว · กดปุ่มบันทึกได้เลย</span>`; }
      catch (e) { waPrefetch(); toast(e && e.name === 'NotAllowedError' ? `ยกเลิก ${WA_NAME} · ใช้รหัสผ่านแทนได้` : errMsg(e), 'error'); }
    });
    return true;
  }
  if (a === 'vehPick') { applyVeh(v); if (v === 'own') setTimeout(() => $('#f-vplate')?.focus(), 50); return true; }
  if (a === 'vehOpen') { if (ST.form) { const sc = $('#view').scrollTop; ST.form.vehOpen = true; render(); $('#view').scrollTop = sc; } return true; }
  if (a === 'carSet' || a === 'carWhy') {
    const f = ST.form; if (!f) return true; const sc = $('#view').scrollTop, st = set();
    if (a === 'carWhy') { f.carWhy = v; }
    else {
      const km = calcForm(f).km, free = Number(st.evFreeKm ?? 150);
      f.evHint = '';
      if (v === 'ev' && !f.evAsked && free > 0 && km > 0 && km <= free) { f.car = 'none'; f.carWhy = f.carWhy || CAR_WHY[0]; f.evHint = `ระยะ ${fmt(km)} กม. ไม่เกิน ${fmt(free)} กม. ระบบเลือก "ไม่เบิก" ให้ก่อน · ถ้าต้องชาร์จข้างนอก กด "รถไฟฟ้า" อีกครั้ง`; }
      else f.car = v;
      if (v === 'ev') f.evAsked = true;
    }
    render(); $('#view').scrollTop = sc; return true;
  }
  return false;
}

// ----- จอแสดงผล (TV) -----
const DKEY = 'c2pay_dtoken';
const getD = () => { try { return localStorage.getItem(DKEY); } catch (e) { return null; } };
const setD = (t) => { try { if (t) localStorage.setItem(DKEY, t); else localStorage.removeItem(DKEY); } catch (e) { /* ไม่เป็นไร */ } };
const TV_REFRESH_MS = 5 * 60 * 1000;
const TV = { mode: null, data: null, at: 0, err: '', timers: [] };
const tvEl = () => { let el = $('#tv'); if (!el) { el = document.createElement('div'); el.id = 'tv'; el.className = 'tvx'; document.body.appendChild(el); } return el; };
function tvClear() { TV.timers.forEach((t) => clearInterval(t)); TV.timers = []; }
function stopTV() { tvClear(); TV.mode = null; TV.data = null; $('#tv')?.remove(); document.documentElement.classList.remove('tv-on'); }
async function tvCall(action, data = {}) {
  if (TV.mode === 'session' || TV.mode === 'preview') return api(action, data);
  return (await FN.httpsCallable('payApi')({ ...data, action, ...(action === 'dispSummary' ? { dtoken: getD() } : {}) })).data;
}
async function startTV(mode) {
  tvClear(); TV.mode = mode; TV.data = null; TV.err = '';
  authEl().hidden = true; $('#stage').hidden = mode !== 'preview' ? true : $('#stage').hidden;
  document.documentElement.classList.add('tv-on');
  tvEl().innerHTML = `<div class="tvc"><div class="tv-load"><div class="spin"></div><span>กำลังโหลดสรุปการเงิน…</span></div></div>`; tvFit();
  await tvRefresh();
  TV.timers.push(setInterval(tvRefresh, TV_REFRESH_MS), setInterval(tvClock, 15000));
}
async function tvRefresh() {
  if (!TV.mode) return;
  try { TV.data = await tvCall('dispSummary'); TV.at = Date.now(); TV.err = ''; }
  catch (e) {
    if (TV.mode === 'display' && e && e.code === 'functions/unauthenticated') { setD(null); stopTV(); showLogin('จอนี้ถูกยกเลิกการจับคู่แล้ว · กด "ใช้เป็นจอแสดงผล (TV)" เพื่อจับคู่ใหม่'); return; }
    if (e && e.silent) { stopTV(); return; }
    TV.err = errMsg(e);
  }
  if (TV.mode) tvRender();
}
function applyVeh(val) {
  if (!ST.form) return;
  const f = ST.form;
  f.vehOpen = false; const st = set(), sc = $('#view').scrollTop; f.evHint = '';
  if (!val) f.veh = { mode: '', id: '', plate: '', prov: '' };
  else if (val === 'own') { if (f.veh.mode === 'none') { f.car = 'fuel'; f.carWhy = ''; } f.veh = { mode: 'own', id: '', plate: f.veh.mode === 'own' ? f.veh.plate : '', prov: f.veh.mode === 'own' ? f.veh.prov : '' }; }
  else if (val === 'none') { f.veh = { mode: 'none', id: '', plate: '', prov: '' }; f.car = 'none'; f.carWhy = VEH_NONE_WHY; }
  else {
    const id = val.slice(3), v = (st.vehicles || ST.settings.vehicles || []).find((x) => x.id === id) || {};
    f.veh = { mode: 'co', id, plate: v.plate || '', prov: v.prov || '' };
    const km = calcForm(f).km, free = Number(st.evFreeKm ?? 150);
    if (v.car === 'ev' && free > 0 && km > 0 && km <= free) { f.car = 'none'; f.carWhy = CAR_WHY[0]; f.evAsked = true; f.evHint = `รถไฟฟ้า ระยะ ${fmt(km)} กม. ไม่เกิน ${fmt(free)} กม. ระบบเลือก "ไม่เบิก" ให้ก่อน · ถ้าต้องชาร์จข้างนอก กด "รถไฟฟ้า"`; }
    else { f.car = v.car === 'ev' ? 'ev' : 'fuel'; if (f.carWhy === VEH_NONE_WHY) f.carWhy = ''; f.evAsked = true; }
  }
  render(); $('#view').scrollTop = sc;
}

document.addEventListener('input', (e) => { const k = e.target.dataset && e.target.dataset.vf; if (k && ST.form && ST.form.veh) ST.form.veh[k] = e.target.value; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && TV.mode && Date.now() - TV.at > TV_REFRESH_MS) tvRefresh(); });
window.addEventListener('resize', () => { if (TV.mode) tvFit(); });
function tvFit() {
  const el = $('#tv'); if (!el) return; const c = $('.tvc', el); if (!c) return;
  const W = window.innerWidth, H = window.innerHeight, wide = W >= 1000 && W / H > 1.2;
  el.classList.toggle('wide', wide); el.classList.toggle('narrow', !wide);
  c.style.zoom = String(wide ? Math.min(W / 1920, H / 1080) : Math.min(1, W / 600));
}
function tvClock() {
  const c = $('#tvClock'); if (!c) return;
  const d = new Date(Date.now() + 7 * 3600e3), days = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  c.innerHTML = `<b class="num">${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}</b><small>${days[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}</small>`;
}
const kfmt = (v) => v >= 1000 ? `${(v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '')}k` : fmt(Math.round(v));
const hhmm = (ms) => { const d = new Date(ms + 7 * 3600e3); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
const range = (a, b) => !a ? '' : a === b || !b ? dt(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))}–${dt(b)}` : `${dt(a)} – ${dt(b)}`;
function tvRender() {
  const S = TV.data, el = tvEl();
  if (!S) { el.innerHTML = `<div class="tvc"><div class="tv-load">${ms('cloud_off')}<span>โหลดข้อมูลไม่ได้ · ${esc(TV.err)}</span><small>ระบบจะลองใหม่อัตโนมัติ</small></div></div>`; tvFit(); return; }
  const [y, m] = S.mon.split('-').map(Number), cur = m - 1;
  const delta = S.month.prev > 0 ? Math.round((S.month.total - S.month.prev) / S.month.prev * 100) : null;
  const kpi = (i, t, v, unit, f, tone) => `<div class="tk"><div class="t">${ms(i)}${t}</div><div class="v num ${tone || ''}">${v}<small>${unit}</small></div><div class="f">${f}</div></div>`;
  const max = Math.max(1, ...S.months);
  const bars = S.months.map((v, i) => `<div class="b ${i === cur ? 'cur' : ''}">${i <= cur && v ? `<em class="num">${kfmt(v)}</em>` : ''}<i style="height:${i <= cur ? Math.max(v ? 2 : 0, v / max * 100) : 0}%"></i></div>`).join('');
  const cmax = Math.max(1, ...S.cats.map((c) => c[1]));
  const cats = S.cats.length ? S.cats.map(([k, v]) => `<div class="hb"><span>${esc(k)}</span><div class="tr"><i style="width:${v / cmax * 100}%"></i></div><b class="num">${fmt(Math.round(v))}</b></div>`).join('') : '<div class="tv-empty">ยังไม่มีค่าใช้จ่ายเดือนนี้</div>';
  const st = (n, l, a, hot, tone) => `<div class="st ${hot ? 'hot' : ''}"><div class="n num ${tone || ''}">${n}</div><div class="l">${l}</div><div class="a num">${a ? fmt(Math.round(a)) : '–'}</div></div>`;
  const P = S.apv;
  const TRIP = { submitted: ['p-w', 'รออนุมัติ'], returned: ['p-w', 'ส่งกลับแก้ไข'], approve: ['p-g', 'อนุมัติแล้ว · รอจ่าย'], open: ['p-g', 'ได้รับเงินแล้ว'], clearSub: ['p-i', 'ส่งเคลียร์แล้ว'], refund: ['p-w', 'รอคืนเงิน'], topup: ['p-w', 'รอจ่ายส่วนต่าง'] };
  const trips = S.trips.list.length ? S.trips.list.map((t) => { const p = t.onTrip ? ['p-i', 'กำลังเดินทาง'] : TRIP[t.status] || ['p-m', '']; return `<div class="li"><span>${esc(t.title)}${t.place ? ` · ${esc(t.place.split(' · ').pop())}` : ''}</span><small>${esc(t.people.join(', '))} · ${range(t.go, t.back)}</small>${p[1] ? `<span class="tp ${p[0]}">${p[1]}</span>` : ''}</div>`; }).join('') : '<div class="tv-empty">ไม่มีทริปที่กำลังจะไป</div>';
  const CL = { late: (n) => ['p-b', `เกินกำหนด ${n} วัน`], warn: (n) => ['p-w', `เหลือ ${n} วัน`], ok: (n) => ['p-m', `เหลือ ${n} วัน`], trip: () => ['p-i', 'ระหว่างทริป'] };
  const clr = S.clear.list.length ? S.clear.list.map((c) => { const p = CL[c.lv](c.n); return `<div class="li"><span>${esc(c.title)}</span><small>${esc(c.staff)} · ${esc(c.no)} · ${fmt(c.amount)}</small><span class="tp ${p[0]}">${p[1]}</span></div>`; }).join('') : '<div class="tv-empty">ไม่มีใบค้างเคลียร์</div>';
  const who = TV.mode === 'display' ? `${ms('tv')}${esc(S.display || 'จอแสดงผล')} · ดูอย่างเดียว` : TV.mode === 'preview' ? `${ms('visibility')}ตัวอย่างหน้าจอสรุป` : `${ms('visibility')}Guest · ดูอย่างเดียว`;
  el.innerHTML = `<div class="tvc"><div class="tvw">
    <header><img class="lg" src="img/icon-192.png" alt=""><div><h1>C2-Pay · สรุปการเงิน</h1><small>บริษัท ซีทูเทค จำกัด · ${MONTH_F[cur]} ${y + 543}</small></div>
      <div class="ro">${who}</div>${S.trialMode ? `<div class="ro trial">${ms('science')}ช่วงทดลองใช้</div>` : ''}
      <div class="clock" id="tvClock"></div>${TV.mode === 'session' ? `<button class="tvbtn" data-act="logout" title="ออกจากระบบ" aria-label="ออกจากระบบ">${ms('logout')}</button>` : TV.mode === 'preview' ? `<button class="tvbtn" data-act="tvExit" aria-label="ปิดหน้าจอสรุป">${ms('close')}</button>` : ''}</header>
    <section class="kpis">
      ${kpi('payments', 'ค่าใช้จ่ายเดือนนี้', fmt(Math.round(S.month.total)), 'บาท', `${delta == null ? '' : `<span class="${delta > 0 ? 'up' : 'ok'}">${delta > 0 ? '▲' : delta < 0 ? '▼' : '•'} ${Math.abs(delta)}%</span> จากเดือนก่อน · `}${S.month.n} รายการ`)}
      ${kpi('savings', 'เงินสำรองจ่ายคงเหลือ', fmt(Math.round(S.pc.balance)), 'บาท', `ใช้ไป ${fmt(Math.round(S.pc.used))} ตั้งแต่เติมล่าสุด · ${S.pc.low ? `<span class="bad">ต่ำกว่า ${fmt(S.pc.lowAlert)} ควรเติม</span>` : 'ปกติ'}`, S.pc.low ? 'bad' : 'ok')}
      ${kpi('approval', 'รอ CEO อนุมัติ', fmt(Math.round(P.ceo.amt)), 'บาท', `${P.ceo.n} ใบเสนอ${P.wait.n ? ` · รอเข้าใบเสนอ ${P.wait.n} รายการ` : ''}`, P.ceo.n ? 'up' : '')}
      ${kpi('fact_check', 'เงินทดรอง/ทริปค้างเคลียร์', fmt(Math.round(S.clear.amt)), 'บาท', `${S.clear.late ? `<span class="bad">${S.clear.late} ใบเกินกำหนด</span> · ` : ''}รวม ${S.clear.n} ใบ`)}
      ${kpi('route', 'ทริปเดือนนี้', S.trips.n, 'ทริป', `${fmt(Math.round(S.trips.km))} กม. · กำลังเดินทาง ${S.trips.onTrip}`)}
    </section>
    <section class="row r1">
      <div class="tc"><h2>${ms('bar_chart')}ค่าใช้จ่ายรายเดือน ปี ${y + 543}<span class="r">หน่วย: บาท</span></h2><div class="bars"><div class="grid0"></div>${bars}</div><div class="mlab">${MON.map((x, i) => `<span class="${i === cur ? 'cur' : ''}">${x}</span>`).join('')}</div></div>
      <div class="tc"><h2>${ms('category')}ตามหมวด · เดือนนี้<span class="r">รวม ${fmt(Math.round(S.month.total))}</span></h2>${cats}</div>
    </section>
    <section class="row r2">
      <div class="tc"><h2>${ms('account_tree')}ใบเสนอ CEO · สถานะการโอน</h2><div class="pipe">${st(P.ceo.n, 'รอ CEO', P.ceo.amt, P.ceo.n, P.ceo.n ? 'up' : '')}${st(P.ceoOk.n, 'รอส่งเข้าระบบ', P.ceoOk.amt)}${st(P.coo.n, 'รอ COO', P.coo.amt)}${st(P.paid.n, 'โอนแล้วเดือนนี้', P.paid.amt, 0, 'ok')}</div>
        <div class="li wait"><span>รอโอนที่ยังไม่เข้าใบเสนอ</span><b class="num">${fmt(Math.round(P.wait.amt))} บาท</b><small>${P.wait.n} รายการ</small></div></div>
      <div class="tc"><h2>${ms('directions_car')}ทริปตอนนี้</h2><div class="list">${trips}</div></div>
      <div class="tc"><h2>${ms('schedule')}ค้างเคลียร์</h2><div class="list">${clr}</div></div>
    </section>
    <footer><span>${ms('sync')} อัปเดตอัตโนมัติทุก 5 นาที · ล่าสุด ${hhmm(TV.at)}</span>${TV.err ? `<span class="bad">${ms('cloud_off')} เชื่อมต่อไม่ได้ · แสดงข้อมูลล่าสุด</span>` : ''}<span>${ms('lock')} ไม่แสดงเลขบัญชีและไฟล์แนบ</span><span style="margin-left:auto">C2-Pay · ${VERSION}</span></footer>
  </div></div>`;
  tvClock(); tvFit();
}

// ----- จับคู่จอ (ฝั่งทีวี) -----
const PAIR = { id: null, secret: null, exp: 0, t1: null, t2: null };
function pairStop() { clearInterval(PAIR.t1); clearInterval(PAIR.t2); PAIR.id = null; }
async function showPair() {
  pairStop(); authEl().hidden = true; $('#stage').hidden = true; document.documentElement.classList.add('tv-on');
  const el = tvEl(); el.className = 'tvx pair';
  el.innerHTML = `<div class="pairc"><div class="tv-load"><div class="spin"></div><span>กำลังขอรหัสจับคู่…</span></div></div>`;
  let r;
  try { r = (await FN.httpsCallable('payApi')({ action: 'dispStart' })).data; }
  catch (e) { el.innerHTML = `<div class="pairc"><p class="bad">${esc(errMsg(e))}</p><button class="btn pri" data-act="tvPair">${ms('refresh')}ลองใหม่</button><button class="btn ghost" data-act="tvPairCancel">กลับไปหน้าเข้าสู่ระบบ</button></div>`; return; }
  PAIR.id = r.pairId; PAIR.secret = r.secret; PAIR.exp = Date.now() + r.ttl;
  el.innerHTML = `<div class="pairc"><img src="img/icon-192.png" alt="" class="lg"><div class="pt">จับคู่จอนี้กับ C2-Pay</div>
    <div class="code num" aria-label="รหัส ${r.code.split('').join(' ')}">${r.code.slice(0, 3)} ${r.code.slice(3)}</div>
    <div class="ph">ให้ Admin เปิด C2-Pay → <b>ตั้งค่า → จอแสดงผล</b> แล้วพิมพ์รหัสนี้</div>
    <div class="pe">รหัสหมดอายุใน <b class="num" id="pairT"></b> นาที · หมดแล้วระบบสร้างรหัสใหม่ให้เอง</div>
    <button class="btn ghost" data-act="tvPairCancel">กลับไปหน้าเข้าสู่ระบบ</button></div>`;
  const tick = () => { const s = Math.max(0, Math.round((PAIR.exp - Date.now()) / 1000)); const t = $('#pairT'); if (t) t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; if (s <= 0) showPair(); };
  tick(); PAIR.t2 = setInterval(tick, 1000);
  PAIR.t1 = setInterval(async () => {
    if (!PAIR.id) return;
    try {
      const p = (await FN.httpsCallable('payApi')({ action: 'dispPoll', pairId: PAIR.id, secret: PAIR.secret })).data;
      if (p.status === 'ok') { pairStop(); setD(p.dtoken); el.className = 'tvx'; startTV('display'); }
      else if (p.status === 'expired') showPair();
    } catch (e) { /* ลองใหม่รอบหน้า */ }
  }, 3000);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'tvPair') { e.stopImmediatePropagation(); showPair(); }
  else if (b.dataset.act === 'tvPairCancel') { e.stopImmediatePropagation(); pairStop(); stopTV(); showLogin(); }
  else if (b.dataset.act === 'tvExit') { e.stopImmediatePropagation(); stopTV(); $('#stage').hidden = false; }
}, true);


// ===== ล็อกหน้าจอมือถือ: ห้ามซูม (นิ้วถ่าง / แตะสองครั้ง) · ห้ามทั้งหน้าเลื่อนเด้ง (เลื่อนได้เฉพาะเนื้อหาข้างใน) =====
['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
// แตะสองครั้งเพื่อซูม: ปิดด้วย CSS touch-action: manipulation (ไม่ดักแตะ เพื่อไม่ให้กดปุ่มติดกันเร็วๆ แล้วหาย)
// คีย์บอร์ดมือถือ: ห้ามดึงหน้ากลับระหว่างพิมพ์ (iOS จะเลื่อนให้เห็นช่องกรอกเอง ถ้าดึงสู้กันจะสั่น) · ปิดคีย์บอร์ดแล้วค่อยคืนตำแหน่ง
const isField = (el) => el && el.matches && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, select');
document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement) && (window.scrollY || window.scrollX)) window.scrollTo(0, 0); }, 150));
// แผ่นยืนยันรหัสผ่าน: วางในพื้นที่ที่มองเห็นจริง (เหนือคีย์บอร์ด) ด้วย visualViewport
function vvSync() { const v = window.visualViewport; if (!v) return; const r = document.documentElement.style; r.setProperty('--vvh', `${Math.round(v.height)}px`); r.setProperty('--vvt', `${Math.round(v.offsetTop)}px`); }
if (window.visualViewport) { window.visualViewport.addEventListener('resize', vvSync); window.visualViewport.addEventListener('scroll', vvSync); vvSync(); }

// ===== แจ้งเตือน (push) — ทำงานแม้ปิดแอป · แตะแล้วเปิดใบนั้นในแอป =====
const VAPID = 'BILlcL9DwhAa7uVz8nFD_uS3ZNMa93EKewWzNQpNv-8RvIMFDb78g5DbKc94Y2iPfuQEGZNyWfyxPEoLc0EiSEM';
const PTOKEN_KEY = 'c2pay_ptoken';
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
function pushEnv() {
  const base = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
  let fcm = false; try { fcm = !!(window.firebase && firebase.messaging && firebase.messaging.isSupported()); } catch (e) { fcm = false; }
  if (base && fcm) return { ok: true };
  if (isIOS() && !isStandalone()) return { ok: false, why: 'ios' };
  return { ok: false, why: 'browser' };
}
const pLS = { get: () => { try { return localStorage.getItem(PTOKEN_KEY) || ''; } catch (e) { return ''; } }, set: (t) => { try { t ? localStorage.setItem(PTOKEN_KEY, t) : localStorage.removeItem(PTOKEN_KEY); } catch (e) {} } };
const PUSH_OPTS = {
  admin: [['req', 'inbox', 'คำขอใหม่จากทีมงาน', 'ขอเบิก · ส่งเคลียร์ · ขอต่อทริป'], ['ceoResult', 'verified', 'ผลจาก CEO', 'อนุมัติ / ไม่อนุมัติใบเสนอ'], ['clear', 'alarm', 'เคลียร์เงินเกินกำหนด', 'สรุปทุกเช้า 08:30'], ['pc', 'savings', 'เงินสำรองจ่ายต่ำ', 'เตือนเมื่อต่ำกว่าเกณฑ์'], ['mine', 'person', 'ใบของฉัน', 'อนุมัติ · โอนเงินแล้ว']],
  ceo: [['ceo', 'approval', 'ใบเสนอรอ CEO อนุมัติ', 'แตะแล้วเปิดใบเสนอนั้นทันที']],
  user: [['mine', 'receipt_long', 'ผลคำขอของฉัน', 'อนุมัติ · ส่งกลับให้แก้ · โอนเงินแล้ว'], ['clear', 'alarm', 'เตือนเคลียร์เงิน', 'ทุกเช้า 08:30 เมื่อใกล้/เกินกำหนด']],
};
async function pushRefresh() {
  const env = pushEnv(); ST.push = { env, perm: env.ok ? Notification.permission : 'default', on: false, prefs: {}, devices: 0, loaded: true };
  if (!env.ok || !ST.me) return;
  try { const r = await api('pushStatus', { ptoken: pLS.get() || undefined }); Object.assign(ST.push, { on: r.on && Notification.permission === 'granted', prefs: r.prefs || {}, devices: r.devices || 0 }); } catch (e) {}
}
async function pushSwReg() {
  const reg = await navigator.serviceWorker.register('c2pay-sw.js', { scope: './' });
  if (!reg.active) await navigator.serviceWorker.ready;
  return reg;
}
async function pushEnable() {
  const p = await Notification.requestPermission();
  if (p !== 'granted') { ST.push.perm = p; throw new Error(p === 'denied' ? 'เครื่องบล็อกการแจ้งเตือนไว้ · เปิดได้ที่ การตั้งค่า → การแจ้งเตือน → C2-Pay' : 'ยังไม่ได้อนุญาตการแจ้งเตือน'); }
  const reg = await pushSwReg();
  const token = await firebase.messaging().getToken({ vapidKey: VAPID, serviceWorkerRegistration: reg });
  if (!token) throw new Error('ขอ token แจ้งเตือนไม่สำเร็จ ลองใหม่อีกครั้ง');
  const label = isIOS() ? 'iPhone/iPad' : /Android/.test(navigator.userAgent) ? 'Android' : /Mac/.test(navigator.userAgent) ? 'Mac' : /Windows/.test(navigator.userAgent) ? 'Windows' : 'อุปกรณ์';
  const r = await api('pushRegister', { ptoken: token, label });
  pLS.set(token); Object.assign(ST.push, { on: true, perm: 'granted', prefs: r.prefs || {} });
}
async function pushDisable() {
  const t = pLS.get();
  try { if (t) await api('pushUnregister', { ptoken: t }); } finally {
    try { await firebase.messaging().deleteToken(); } catch (e) {}
    pLS.set(''); ST.push.on = false;
  }
}
function pushCard() {
  const me = ST.me; if (!me || ['none', 'guest'].includes(me.role)) return '';
  const P = ST.push; const h = `<h3>${ms('notifications')}การแจ้งเตือน</h3>`;
  if (!P) { setTimeout(() => pushRefresh().then(() => { if (ST.view === 'profile') render(); }), 0); return `<div class="card" id="pushCard">${h}<p style="margin:0;color:var(--sub)">กำลังตรวจสอบ…</p></div>`; }
  if (!P.env.ok) return `<div class="card" id="pushCard">${h}<div class="infob">${ms('info')}<span>${P.env.why === 'ios' ? 'บน iPhone/iPad ต้อง<b>ติดตั้ง C2-Pay ลงหน้าจอโฮม</b>ก่อน (Safari → ปุ่มแชร์ → เพิ่มไปยังหน้าจอโฮม) แล้วเปิดจากไอคอน · ต้องเป็น iOS 16.4 ขึ้นไป' : 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน ลองใช้ Chrome / Edge / Safari รุ่นใหม่'}</span></div></div>`;
  if (P.perm === 'denied') return `<div class="card" id="pushCard">${h}<div class="infob warn">${ms('notifications_off')}<span>เครื่องนี้บล็อกการแจ้งเตือนของ C2-Pay ไว้ · เปิดได้ที่ <b>การตั้งค่าเครื่อง → การแจ้งเตือน → C2-Pay</b> แล้วกลับมากดเปิดอีกครั้ง</span></div></div>`;
  if (!P.on) return `<div class="card" id="pushCard">${h}<p style="margin:0 0 12px;color:var(--sub)">รับแจ้งเตือนบนเครื่องนี้แม้ไม่ได้เปิดแอป · แตะแจ้งเตือนแล้วเปิดใบนั้นทันที</p><button class="btn pri" data-act="pushOn">${ms('notifications_active')}เปิดการแจ้งเตือนบนเครื่องนี้</button>${P.devices ? `<p style="margin:10px 0 0;color:var(--sub);font-size:12.5px">เปิดไว้แล้วบนอุปกรณ์อื่น ${P.devices} เครื่อง</p>` : ''}</div>`;
  const opts = PUSH_OPTS[me.role] || PUSH_OPTS.user;
  const rows = opts.map(([k, i, t, s]) => `<label class="drow prow"><span class="dic">${ms(i)}</span><span style="flex:1;min-width:0"><b>${t}</b><small>${s}</small></span><input type="checkbox" class="pswitch" data-pk="${k}" ${P.prefs[k] !== false ? 'checked' : ''} aria-label="${t}"></label>`).join('');
  return `<div class="card" id="pushCard">${h}<div class="pon">${ms('check_circle')}เปิดอยู่บนเครื่องนี้</div><div>${rows}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn" data-act="pushTest">${ms('send')}ส่งแจ้งเตือนทดสอบ</button><button class="btn dout" data-act="pushOff">${ms('notifications_off')}ปิดบนเครื่องนี้</button></div></div>`;
}
async function pushClick(a, v, b) {
  if (a === 'pushOn') { await busy(b, async () => { try { await pushEnable(); toast('เปิดการแจ้งเตือนแล้ว', 'notifications_active'); } catch (e) { fail(e); } render(); }); return true; }
  if (a === 'pushOff') { await busy(b, async () => { await pushDisable(); toast('ปิดการแจ้งเตือนบนเครื่องนี้แล้ว', 'notifications_off'); render(); }); return true; }
  if (a === 'pushTest') { await busy(b, async () => { const r = await api('pushTest', { ptoken: pLS.get() }); toast(r.ok ? 'ส่งแล้ว · รอสักครู่จะเห็นแจ้งเตือน' : 'ส่งไม่สำเร็จ · ลองปิดแล้วเปิดใหม่', r.ok ? 'send' : 'error'); }); return true; }
  return false;
}
document.addEventListener('change', async (e) => {
  const el = e.target; if (!el.classList || !el.classList.contains('pswitch') || !ST.push) return;
  const k = el.dataset.pk, val = el.checked; ST.push.prefs[k] = val; el.disabled = true;
  try { await api('pushPrefs', { ptoken: pLS.get(), prefs: { [k]: val } }); } catch (err) { el.checked = !val; ST.push.prefs[k] = !val; fail(err); }
  el.disabled = false;
});
// เปิดหน้าตามลิงก์ในแจ้งเตือน: ?open=เลขใบ · ?apv=เลขใบเสนอ · ?view=pc|clear
async function deepLink(href) {
  let u; try { u = new URL(href, location.href); } catch (e) { return; }
  const open = u.searchParams.get('open'), apv = u.searchParams.get('apv'), view = u.searchParams.get('view');
  if (!open && !apv && !view) return;
  if (location.search) { try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {} }
  if (!ST.me || $('#stage').hidden) return;
  try {
    if (open) {
      ST.trv = await api('trvList');
      ST.view = isAdmin() || isCeo() ? 'claims' : 'home'; render();
      if (doc(open)) drawDoc(open); else toast('ไม่พบใบ ' + open + ' หรือไม่มีสิทธิ์ดู', 'error');
    } else if (apv && (isAdmin() || isCeo())) {
      ST.apv = await api('apvQueue'); ST.view = isCeo() ? 'ceoq' : 'payq'; render();
      if (ST.apv.batches.some((x) => x.no === apv)) drawBatch(apv); else toast('ไม่พบใบเสนอ ' + apv, 'error');
    } else if (view === 'pc' && (isAdmin() || isCeo())) { ST.pc = null; ST.view = 'pc'; closeDrawer(); render(); }
    else if (view === 'clear') { ST.trv = null; ST.view = isAdmin() ? 'clear' : 'home'; closeDrawer(); render(); }
  } catch (e) { fail(e); }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.c2pay === 'open' && e.data.url) deepLink(e.data.url); if (e.data && e.data.c2pay === 'bell') bellPoll(true); });

// ===== รอบ 13: กระดิ่งแจ้งเตือนในแอป =====
// อัปเดตเอง: ทันทีเมื่อมี push เข้าเครื่องนี้ (service worker ส่งข้อความมา) · ทุก 30 วินาทีตอนเปิดหน้าอยู่ · ทุกครั้งที่กลับมาที่แท็บ
const bellOk = () => !!(ST.me && !['none', 'guest'].includes(ST.me.role) && !ST.me.display);
const bellShown = () => $('#drawer').classList.contains('on') && !!$('#drawer .bellh');
const bellIcon = (k) => (Object.values(PUSH_OPTS).flat().find((o) => o[0] === k) || [])[1] || 'notifications';
async function bellPoll(force) {
  if (!bellOk() || $('#stage').hidden || (document.hidden && force !== true)) return;
  try {
    if (bellShown()) Object.assign(ST.bell, await api('bellList'));
    else ST.bell.unread = (await api('bellCount')).unread;
    paintBell();
  } catch (e) { /* เงียบ · ลองใหม่รอบหน้า */ }
}
function paintBell() {
  const n = ST.bell.unread || 0, el = $('#bellN');
  if (el) { el.hidden = !n; el.textContent = n > 99 ? '99+' : n; }
  if (bellShown()) { const open = !!($('#drawer details.bset') || {}).open; $('#drawer').innerHTML = bellHtml(open); }
}
function bellHtml(setOpen) {
  const B = ST.bell, opts = PUSH_OPTS[ST.me.role] || PUSH_OPTS.user;
  const list = B.items.map((x) => `<div class="drow bitem ${x.read ? '' : 'unread'}"><button class="bgo" data-act="bellGo" data-v="${esc(x.id)}"><span class="dic">${ms(bellIcon(x.kind))}</span><span class="btx"><b>${esc(x.title)}</b>${x.body ? `<small>${esc(x.body)}</small>` : ''}<small>${dtTime(x.at)}</small></span></button><button class="btn sm ghost" data-act="bellDel" data-v="${esc(x.id)}" aria-label="ลบแจ้งเตือนนี้" title="ลบ">${ms('close')}</button></div>`).join('') || '<div class="empty">ยังไม่มีแจ้งเตือน</div>';
  const prefs = opts.map(([k, i, t]) => `<label class="drow prow"><span class="dic">${ms(i)}</span><span style="flex:1;min-width:0"><b>${t}</b></span><input type="checkbox" class="pswitch" data-bpk="${k}" ${B.prefs[k] !== false ? 'checked' : ''} aria-label="แสดง${t}ในกระดิ่ง"></label>`).join('');
  const hasRead = B.items.some((x) => x.read);
  return `<div class="dh bellh"><h2>การแจ้งเตือน</h2><span style="margin-left:auto;display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${B.unread ? `<button class="btn sm ghost" data-act="bellAll">${ms('done_all')}อ่านทั้งหมด</button>` : ''}${hasRead ? `<button class="btn sm ghost" data-act="bellClear" title="ลบแจ้งเตือนที่อ่านแล้วทั้งหมด">${ms('delete_sweep')}ล้างที่อ่านแล้ว</button>` : ''}</span><button class="btn sm ghost x" data-act="closeDrawer" aria-label="ปิด">${ms('close')}</button></div>
    <div class="db"><div>${list}</div><details class="bset" ${setOpen ? 'open' : ''}><summary>${ms('tune')}เลือกเรื่องที่แสดงในกระดิ่ง</summary>${prefs}<p class="formula">ปิดแล้ว เรื่องนั้นจะไม่เข้ากระดิ่ง · ไม่กระทบแจ้งเตือนบนมือถือ (ตั้งค่าที่หน้าโปรไฟล์)</p></details></div>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act^="bell"]'); if (!b) return;
  const a = b.dataset.act, id = b.dataset.v, B = ST.bell;
  try {
    if (a === 'bell') { openDrawer(`<div class="dh bellh"><h2>การแจ้งเตือน</h2><button class="btn sm ghost x" data-act="closeDrawer" aria-label="ปิด">${ms('close')}</button></div><div class="db"><div class="empty">กำลังโหลด…</div></div>`); Object.assign(B, await api('bellList')); paintBell(); }
    else if (a === 'bellGo') {
      const x = B.items.find((i) => i.id === id); if (!x) return;
      if (!x.read) { x.read = true; B.unread = Math.max(0, B.unread - 1); api('bellRead', { id }).catch(() => {}); }
      paintBell();
      if (/[?&](open|apv|view)=/.test(x.url)) deepLink(x.url); else closeDrawer();
    }
    else if (a === 'bellDel') { B.items = B.items.filter((i) => i.id !== id); paintBell(); B.unread = (await api('bellDel', { id })).unread; paintBell(); }
    else if (a === 'bellClear') {
      const keep = B.items.filter((i) => !i.read); B.items = keep; paintBell();
      const r = await api('bellClearRead', {}); B.unread = r.unread; Object.assign(B, await api('bellList')); paintBell();
      toast(r.removed ? `ล้างแจ้งเตือนที่อ่านแล้ว ${r.removed} รายการ` : 'ไม่มีแจ้งเตือนที่อ่านแล้ว', 'delete_sweep');
    }
    else if (a === 'bellAll') { B.items.forEach((i) => { i.read = true; }); B.unread = 0; paintBell(); B.unread = (await api('bellRead', {})).unread; paintBell(); }
  } catch (err) { fail(err); }
});
document.addEventListener('change', async (e) => {
  const k = e.target.dataset && e.target.dataset.bpk; if (!k) return;
  try { ST.bell.prefs = (await api('bellPrefs', { prefs: { [k]: e.target.checked } })).prefs; toast(e.target.checked ? 'แสดงในกระดิ่งแล้ว' : 'ไม่แสดงในกระดิ่งแล้ว', 'notifications'); }
  catch (err) { e.target.checked = !e.target.checked; fail(err); }
});
setInterval(bellPoll, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) bellPoll(); });

boot();
})();
