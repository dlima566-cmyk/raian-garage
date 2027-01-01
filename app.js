"use strict";
/* Raian Garage — app standalone (Firebase Hosting + Auth + Firestore).
   MODO DEMONSTRAÇÃO só com ?demo=1 explícito na URL. Sem isso, o app é
   sempre o sistema real: se o config.js falhar, usa a config embutida de
   reserva; se o SDK não carregar, mostra erro de conexão (nunca demo). */

// ---------- lógica pura (testável em Node) ----------
const RG = (() => {
  const toMin = t => { const [h, m] = String(t).split(":").map(Number); return h * 60 + (m || 0); };
  const toHHMM = min => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  const money = v => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function defaultSettings() {
    return {
      name: "Raian Garage", subtitle: "Estética Automotiva",
      whatsapp: "84994774427", address: "Rua das Pereiras, Manimbu",
      cnpj: "", email: "",
      openDays: [0, 6], open: "07:00", close: "18:00",
      lunchStart: "12:00", lunchEnd: "13:30",
      capacity: 2, slotMinutes: 30, minAdvanceMin: 60, windowDays: 30,
      blocked: [], generalCommission: 10,
      goals: { daily: 400, monthly: 6000 }, priceNotice: true
    };
  }
  // Descrições padrão dos serviços atuais. Serviço salvo antigo (sem o campo
  // description) usa o padrão; descrição salva vazia ("") é respeitada.
  const DEFAULT_DESCRIPTIONS = {
    "lav-basica": "Lavagem externa completa com secagem e pretinho nos pneus.",
    "lav-premium": "Lavagem detalhada por dentro e por fora, com acabamento caprichado.",
    "cera": "Cera protetora que devolve o brilho e protege a pintura.",
    "plasticos": "Revitaliza e protege plásticos e borrachas contra o sol.",
    "interna": "Higienização completa de bancos, carpetes, teto e painel."
  };
  const SERVICE_DESCRIPTION_MAX = 2000;
  const serviceDescription = svc => !svc ? ""
    : (svc.description === null || svc.description === undefined
        ? (DEFAULT_DESCRIPTIONS[svc.id] || "") : String(svc.description));
  // Salva a descrição completa até o limite (2000); só corta o que passar disso.
  const cleanServiceDescription = value =>
    String(value ?? "").trim().slice(0, SERVICE_DESCRIPTION_MAX);
  // Resumo elegante pra vitrine: descrição longa aparece resumida e o
  // cliente expande com "Ver mais" (texto completo continua salvo/publicado).
  function serviceDescriptionPreview(svc, max = 180) {
    const full = serviceDescription(svc);
    if (full.length <= max) return { text: full, truncated: false };
    const flat = full.replace(/\s+/g, " ").trim();
    const cut = flat.slice(0, max + 1);
    const at = cut.lastIndexOf(" ");
    return { text: (at > 80 ? cut.slice(0, at) : flat.slice(0, max)).trimEnd() + "…", truncated: true };
  }
  // Preços por tipo de veículo: o dono preenche só os tipos que quiser
  // (service.pricesByType); tipo sem preço próprio usa o preço padrão.
  // Estado antigo sem o campo funciona (tudo no padrão).
  const VEHICLE_TYPES = [
    { id: "hatch", label: "Hatch (pequeno)", icon: "🚗" },
    { id: "sedan", label: "Sedan (médio)", icon: "🚘" },
    { id: "suv", label: "SUV", icon: "🚙" },
    { id: "picape", label: "Picape", icon: "🛻" },
    { id: "caminhao", label: "Caminhão", icon: "🚚" },
    { id: "moto", label: "Moto", icon: "🏍️" }
  ];
  const vehicleTypeLabel = id => (VEHICLE_TYPES.find(t => t.id === id) || {}).label || "";
  function cleanPricesByType(obj) {
    const out = {};
    if (!obj || typeof obj !== "object") return out;
    for (const t of VEHICLE_TYPES) {
      const v = obj[t.id];
      if (v === null || v === undefined || v === "") continue;
      const n = Number(String(v).replace(",", "."));
      if (Number.isFinite(n) && n >= 0) out[t.id] = n;
    }
    return out;
  }
  function priceFor(service, vehicleType) {
    if (!service) return 0;
    const byType = cleanPricesByType(service.pricesByType);
    return vehicleType && byType[vehicleType] !== undefined
      ? byType[vehicleType] : (Number(service.price) || 0);
  }
  function seedServices() {
    return [
      { id: "lav-basica", name: "Lavagem básica", description: DEFAULT_DESCRIPTIONS["lav-basica"], price: 50, durationMin: 60, active: true, commission: null, pricesByType: {} },
      { id: "lav-premium", name: "Lavagem premium", description: DEFAULT_DESCRIPTIONS["lav-premium"], price: 90, durationMin: 120, active: true, commission: null, pricesByType: {} },
      { id: "cera", name: "Cera na pintura", description: DEFAULT_DESCRIPTIONS["cera"], price: 120, durationMin: 120, active: true, commission: null, pricesByType: {} },
      { id: "plasticos", name: "Proteção dos plásticos", description: DEFAULT_DESCRIPTIONS["plasticos"], price: 80, durationMin: 60, active: true, commission: null, pricesByType: {} },
      { id: "interna", name: "Limpeza interna completa", description: DEFAULT_DESCRIPTIONS["interna"], price: 180, durationMin: 180, active: true, commission: null, pricesByType: {} }
    ];
  }
  function nextOpenDay(settings, from) {
    const d = new Date(from); d.setHours(0, 0, 0, 0);
    for (let i = 0; i < 14; i++) { if (settings.openDays.includes(d.getDay())) return d; d.setDate(d.getDate() + 1); }
    return d;
  }
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

  function seedState(now = new Date()) {
    const s = defaultSettings();
    const sat = iso(nextOpenDay(s, now));
    const mk = (o) => Object.assign({ id: uid(), example: true, createdAt: now.toISOString() }, o);
    return {
      settings: s, services: seedServices(),
      clients: [
        mk({ name: "Cliente Exemplo", whatsapp: "84999990000", vehicles: [{ id: uid(), model: "VW Polo", plate: "ABC1D23" }] }),
        mk({ name: "Maria Exemplo", whatsapp: "84988880000", vehicles: [{ id: uid(), model: "Hyundai Creta", plate: "XYZ9K87" }] })
      ],
      bookings: [
        mk({ clientName: "Cliente Exemplo", whatsapp: "84999990000", vehicle: "VW Polo", plate: "ABC1D23", serviceId: "lav-premium", date: sat, time: "08:00", status: "pendente", source: "link" }),
        mk({ clientName: "Maria Exemplo", whatsapp: "84988880000", vehicle: "Hyundai Creta", plate: "XYZ9K87", serviceId: "lav-basica", date: sat, time: "09:00", status: "pendente", source: "link" })
      ],
      orders: [
        mk({ clientName: "Cliente Exemplo", whatsapp: "84999990000", vehicle: "VW Polo", plate: "ABC1D23", items: ["lav-basica"], date: sat, time: "07:30", status: "lavando", discount: 0, employee: "Ruan", checklist: { notes: "", photos: [] } })
      ],
      finance: [], followupsDone: []
    };
  }

  // Ocupação: reservas confirmadas + OS não entregues/canceladas.
  function occupancy(state, date) {
    const dur = id => (state.services.find(s => s.id === id) || {}).durationMin || 60;
    const out = [];
    for (const b of state.bookings || []) if (b.date === date && b.status === "confirmada")
      out.push({ start: toMin(b.time), end: toMin(b.time) + dur(b.serviceId) });
    for (const o of state.orders || []) if (o.date === date && !["entregue", "cancelada"].includes(o.status)) {
      const d = (o.items || []).reduce((a, id) => a + dur(id), 0) || 60;
      out.push({ start: toMin(o.time), end: toMin(o.time) + d });
    }
    return out;
  }

  // Grade de horários de um dia para um serviço. Retorna {closed, reason, slots:[{time,free,remaining,reason}]}
  function daySlots(state, dateStr, serviceId, now = new Date()) {
    const s = state.settings;
    const svc = state.services.find(x => x.id === serviceId) || { durationMin: 60 };
    const [y, m, d] = dateStr.split("-").map(Number);
    const day = new Date(y, m - 1, d);
    const blocked = (s.blocked || []).find(b => b.date === dateStr);
    if (blocked) return { closed: true, reason: "Fechado neste dia" + (blocked.reason ? ": " + blocked.reason : ""), slots: [] };
    if (!s.openDays.includes(day.getDay())) return { closed: true, reason: "Fechado neste dia — atendemos sábado e domingo.", slots: [] };
    const occ = occupancy(state, dateStr);
    const slots = [];
    for (let t = toMin(s.open); t < toMin(s.close); t += s.slotMinutes) {
      const end = t + svc.durationMin;
      let reason = null;
      const slotDate = new Date(y, m - 1, d, Math.floor(t / 60), t % 60);
      if (slotDate <= now) reason = "passado";
      else if (slotDate - now < s.minAdvanceMin * 60000) reason = "antecedência mínima";
      else if (end > toMin(s.close)) reason = "não cabe";
      else if (s.lunchStart && t < toMin(s.lunchEnd) && end > toMin(s.lunchStart)) reason = "almoço";
      let maxOverlap = 0;
      for (let p = t; p < end; p += 15) {
        const c = occ.filter(o => o.start <= p && p < o.end).length;
        if (c > maxOverlap) maxOverlap = c;
      }
      const remaining = Math.max(0, s.capacity - maxOverlap);
      if (!reason && remaining <= 0) reason = "lotado";
      slots.push({ time: toHHMM(t), end: toHHMM(end), free: !reason, remaining, reason });
    }
    return { closed: false, slots };
  }

  // Preço aplicado na ordem: o gravado na criação (appliedPrices) manda;
  // ordem antiga sem ele usa o preço do tipo do veículo (ou o padrão).
  function orderItemPrice(state, order, serviceId) {
    const applied = order && order.appliedPrices ? order.appliedPrices[serviceId] : undefined;
    if (applied !== undefined && applied !== null && Number.isFinite(Number(applied))) return Number(applied);
    return priceFor(state.services.find(s => s.id === serviceId), order && order.vehicleType);
  }
  function orderTotal(state, order) {
    const sum = (order.items || []).reduce((a, id) => a + orderItemPrice(state, order, id), 0);
    return Math.max(0, sum - (Number(order.discount) || 0));
  }
  // Comissão por serviço, com percentual geral de reserva.
  function orderCommission(state, order) {
    const totalItems = (order.items || []).reduce((a, id) => a + orderItemPrice(state, order, id), 0);
    const factor = totalItems > 0 ? orderTotal(state, order) / totalItems : 0;
    return (order.items || []).reduce((a, id) => {
      const svc = state.services.find(s => s.id === id); if (!svc) return a;
      const pct = (svc.commission === null || svc.commission === undefined || svc.commission === "")
        ? state.settings.generalCommission : Number(svc.commission);
      return a + orderItemPrice(state, order, id) * factor * pct / 100;
    }, 0);
  }
  const waLink = (number, text) => {
    const n = String(number || "").replace(/\D/g, "");
    const full = n.startsWith("55") ? n : "55" + n;
    return "https://wa.me/" + full + (text ? "?text=" + encodeURIComponent(text) : "");
  };
  const fmtWhats = n => {
    const d = String(n || "").replace(/\D/g, "").replace(/^55/, "");
    return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d;
  };
  const fmtDate = isoStr => { const [y, m, d] = String(isoStr).split("-"); return `${d}/${m}/${y}`; };

  // Documento público da vitrine (shop/public): serviços, horários, contato e
  // ocupação anonimizada — NUNCA nome/telefone/placa de cliente.
  function publicShopData(state) {
    const s = state.settings;
    const settings = { name: s.name, subtitle: s.subtitle, whatsapp: s.whatsapp, address: s.address,
      cnpj: s.cnpj || "", openDays: s.openDays, open: s.open, close: s.close,
      lunchStart: s.lunchStart, lunchEnd: s.lunchEnd, capacity: s.capacity,
      slotMinutes: s.slotMinutes, minAdvanceMin: s.minAdvanceMin, windowDays: s.windowDays,
      blocked: s.blocked || [], priceNotice: !!s.priceNotice };
    return {
      settings,
      services: (state.services || []).map(x => ({ id: x.id, name: x.name, description: serviceDescription(x), price: x.price, pricesByType: cleanPricesByType(x.pricesByType), durationMin: x.durationMin, active: !!x.active })),
      bookings: (state.bookings || []).filter(b => b.status === "confirmada")
        .map(b => ({ date: b.date, time: b.time, serviceId: b.serviceId, status: "confirmada" })),
      orders: (state.orders || []).filter(o => !["entregue", "cancelada"].includes(o.status))
        .map(o => ({ date: o.date, time: o.time, items: o.items || [], status: o.status })),
      updatedAt: new Date().toISOString()
    };
  }

  // Validação da solicitação pública (mesmas regras da grade de disponibilidade).
  function validateBookingRequest(state, req, now = new Date()) {
    const name = String(req.clientName || "").trim();
    const whats = String(req.whatsapp || "").replace(/\D/g, "");
    const vehicle = String(req.vehicle || "").trim();
    if (!name || name.length > 80) return { ok: false, error: "Informe seu nome." };
    if (whats.length < 10 || whats.length > 13) return { ok: false, error: "Informe um WhatsApp válido com DDD." };
    if (!vehicle || vehicle.length > 60) return { ok: false, error: "Informe o carro." };
    if (String(req.plate || "").length > 10) return { ok: false, error: "Placa inválida." };
    if (req.vehicleType && !VEHICLE_TYPES.some(t => t.id === req.vehicleType))
      return { ok: false, error: "Escolha o tipo do veículo." };
    const svc = (state.services || []).find(x => x.id === req.serviceId && x.active);
    if (!svc) return { ok: false, error: "Escolha um serviço." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.date || "") || !/^\d{2}:\d{2}$/.test(req.time || ""))
      return { ok: false, error: "Escolha dia e horário." };
    const day = daySlots(state, req.date, req.serviceId, now);
    if (day.closed) return { ok: false, error: day.reason || "Fechado neste dia." };
    const slot = day.slots.find(x => x.time === req.time);
    if (!slot || !slot.free)
      return { ok: false, error: "Esse horário não está livre" + (slot && slot.reason ? " (" + slot.reason + ")" : "") + ". Escolha outro." };
    return { ok: true };
  }

  // Validade/renovação (shop/license): sem documento ou data inválida => ativo
  // sem aviso (não travar por falta de configuração). Vence no fim do dia de
  // expiresAt (fuso local); faltando ≤7 dias avisa; vencido tem 5 dias de
  // carência (funciona com banner forte) e só depois bloqueia a área interna.
  function licenseStatus(license, now = new Date()) {
    const raw = license && license.expiresAt;
    if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(String(raw)))
      return { status: "ativo", daysLeft: null, expiresAt: null };
    const [y, m, d] = String(raw).split("-").map(Number);
    const exp = new Date(y, m - 1, d);
    if (exp.getFullYear() !== y || exp.getMonth() !== m - 1 || exp.getDate() !== d)
      return { status: "ativo", daysLeft: null, expiresAt: null };
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const daysLeft = Math.round((exp - today) / 86400000);
    if (daysLeft < -5) return { status: "vencido", daysLeft, expiresAt: String(raw) };
    if (daysLeft < 0) return { status: "carencia", daysLeft, graceLeft: 5 + daysLeft, expiresAt: String(raw) };
    if (daysLeft <= 7) return { status: "aviso", daysLeft, expiresAt: String(raw) };
    return { status: "ativo", daysLeft, expiresAt: String(raw) };
  }

  // Controle do David (admin): renovar soma 30 dias a partir do vencimento
  // atual se ainda válido (não perde dias pagos); vencido/sem data, de hoje.
  // Bloquear põe o vencimento 10 dias atrás (passa dos 5 de carência).
  function addDaysIso(isoStr, days) {
    const [y, m, d] = String(isoStr).split("-").map(Number);
    const dt = new Date(y, m - 1, d); dt.setDate(dt.getDate() + days);
    return iso(dt);
  }
  function renewLicenseDate(license, now = new Date()) {
    const st = licenseStatus(license, now);
    const base = st.expiresAt && st.daysLeft >= 0 ? st.expiresAt : iso(now);
    return addDaysIso(base, 30);
  }
  function blockedLicenseDate(now = new Date()) { return addDaysIso(iso(now), -10); }

  // Painel: faturamento (receitas lançadas) do período + contadores do pátio.
  function dashboardStats(state, period = "hoje", now = new Date()) {
    const hoje = iso(now);
    const ontemD = new Date(now); ontemD.setDate(ontemD.getDate() - 1);
    const seteD = new Date(now); seteD.setDate(seteD.getDate() - 6);
    const inPeriod = d => period === "ontem" ? d === iso(ontemD)
      : period === "7dias" ? (d >= iso(seteD) && d <= hoje) : d === hoje;
    const revenue = (state.finance || [])
      .filter(f => f.kind === "receita" && inPeriod(f.date))
      .reduce((a, f) => a + (Number(f.value) || 0), 0);
    const orders = state.orders || [];
    const counts = {
      parafazer: orders.filter(o => o.status === "aguardando").length,
      servico: orders.filter(o => ["lavando", "finalizando"].includes(o.status)).length,
      concluido: orders.filter(o => o.status === "pronto").length,
      pago: orders.filter(o => o.status === "entregue").length
    };
    const todayOrders = orders.filter(o => o.date === hoje && o.status !== "cancelada")
      .sort((a, b) => String(a.time).localeCompare(String(b.time)));
    return { revenue, counts, todayOrders };
  }

  // Checklist de avarias por lugar do carro. Marcações em
  // checklist.damages ({ "Amassados": true }) e personalizadas em
  // checklist.customDamages (["Farol trincado"], já marcadas). Ordem antiga
  // sem esses campos abre vazia — sem migração manual.
  const DAMAGE_CATEGORIES = [
    { name: "Exterior", items: ["Amassados", "Arranhões na lataria", "Risco no para-choque", "Mancha na pintura"] },
    { name: "Interior", items: ["Manchas no estofado", "Painel riscado", "Falta de peça/acessório"] },
    { name: "Rodas", items: ["Pneus desgastados", "Roda amassada"] },
    { name: "Vidros", items: ["Vidros trincados", "Vidro quebrado"] }
  ];
  function damageSummary(checklist) {
    const ck = checklist || {};
    const marked = ck.damages || {};
    const groups = DAMAGE_CATEGORIES
      .map(c => ({ name: c.name, items: c.items.filter(i => marked[i]) }))
      .filter(g => g.items.length);
    const custom = (Array.isArray(ck.customDamages) ? ck.customDamages : [])
      .map(x => String(x || "").trim()).filter(Boolean);
    const count = groups.reduce((a, g) => a + g.items.length, 0) + custom.length;
    return { groups, custom, count };
  }
  function setDamage(checklist, item, checked) {
    checklist.damages = checklist.damages || {};
    if (checked) checklist.damages[item] = true; else delete checklist.damages[item];
    return damageSummary(checklist).count;
  }
  // Retorna true se entrou (ou marcou item padrão de mesmo nome).
  function addCustomDamage(checklist, text) {
    const t = String(text || "").trim().slice(0, 80);
    if (!t) return false;
    const std = DAMAGE_CATEGORIES.flatMap(c => c.items)
      .find(i => i.toLowerCase() === t.toLowerCase());
    if (std) { setDamage(checklist, std, true); return true; }
    checklist.customDamages = Array.isArray(checklist.customDamages) ? checklist.customDamages : [];
    if (checklist.customDamages.some(x => String(x).toLowerCase() === t.toLowerCase())) return false;
    checklist.customDamages.push(t);
    return true;
  }
  function removeCustomDamage(checklist, text) {
    if (!Array.isArray(checklist.customDamages)) return false;
    const before = checklist.customDamages.length;
    checklist.customDamages = checklist.customDamages.filter(x => x !== text);
    return checklist.customDamages.length !== before;
  }

  return { toMin, toHHMM, uid, money, esc, defaultSettings, seedServices, serviceDescription, SERVICE_DESCRIPTION_MAX, cleanServiceDescription, serviceDescriptionPreview, VEHICLE_TYPES, vehicleTypeLabel, cleanPricesByType, priceFor, orderItemPrice, seedState, occupancy, daySlots, orderTotal, orderCommission, waLink, fmtWhats, fmtDate, iso, publicShopData, validateBookingRequest, licenseStatus, renewLicenseDate, blockedLicenseDate, addDaysIso, dashboardStats, DAMAGE_CATEGORIES, damageSummary, setDamage, addCustomDamage, removeCustomDamage };
})();

if (typeof module !== "undefined" && module.exports) module.exports = RG;

// ---------- app (navegador) ----------
if (typeof window !== "undefined" && typeof document !== "undefined") {
const { esc, money, uid, daySlots, orderTotal, orderCommission, waLink, fmtWhats, fmtDate, iso, serviceDescription, SERVICE_DESCRIPTION_MAX, cleanServiceDescription, serviceDescriptionPreview, VEHICLE_TYPES, vehicleTypeLabel, priceFor } = RG;
// Demonstração NUNCA por falha: só com ?demo=1 explícito (testes/apresentação).
const DEMO_MODE = new URLSearchParams(window.location.search).get("demo") === "1";
// Config pública de reserva (mesmos valores do config.js): se o config.js
// não carregar ou vier vazio, o sistema real continua de pé. Quem protege
// os dados são as regras do Firestore, não esta config.
const FALLBACK_FIREBASE_CONFIG = {
  apiKey: "AIzaSyBVUdYNT8kbrYBYD3x_g3McE-nECQFXO8o",
  authDomain: "raian-garage.firebaseapp.com",
  projectId: "raian-garage",
  storageBucket: "raian-garage.firebasestorage.app",
  messagingSenderId: "276799417573",
  appId: "1:276799417573:web:de3c6aa2dc5bd50b4eb80c"
};
const validFirebaseConfig = c => !!(c && c.apiKey && c.projectId &&
  !/COLE|SEU[-_]/i.test(String(c.apiKey) + String(c.projectId)));
const CFG = { firebaseConfig: validFirebaseConfig((window.RAIAN_CONFIG || {}).firebaseConfig)
  ? window.RAIAN_CONFIG.firebaseConfig : FALLBACK_FIREBASE_CONFIG };
// FB_ON = sistema real (tudo que não é ?demo=1). fb só existe depois que o
// SDK carrega; falha de rede vira tela de erro, jamais dados de exemplo.
let FB_ON = !DEMO_MODE, fb = null;
let publicError = false;      // vitrine não carregou do Firebase => plano B WhatsApp
let license = null;           // shop/license (validade); null = sem doc => ativo
async function loadFirebase(attempt) {
  const V = "10.14.1", B = "https://www.gstatic.com/firebasejs/" + V + "/";
  // Nas retentativas, query nova pra não reaproveitar import que já falhou.
  const q = attempt > 1 ? "?retry=" + attempt : "";
  const [appM, authM, fsM] = await Promise.all([
    import(B + "firebase-app.js" + q), import(B + "firebase-auth.js" + q),
    import(B + "firebase-firestore.js" + q)
  ]);
  const app = appM.initializeApp(CFG.firebaseConfig);
  fb = { auth: authM.getAuth(app), db: fsM.getFirestore(app), authM, fsM };
}
async function loadFirebaseWithRetry() {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { await loadFirebase(attempt); return; }
    catch (e) {
      lastError = e;
      if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 900));
    }
  }
  throw lastError || new Error("SDK do Firebase não carregou");
}
const DEMO_KEY = "raian-garage-demo-v1";
const DEMO_USERS = {
  raian: { pass: "demo123", name: "Raian", role: "dono" },
  ruan: { pass: "demo123", name: "Ruan", role: "socio" },
  david: { pass: "demo123", name: "David", role: "admin" }
};
const STATUS = { aguardando: "Aguardando", lavando: "Lavando", finalizando: "Finalizando", pronto: "Pronto", entregue: "Entregue", cancelada: "Cancelada" };

let state = null;          // estado completo (interno) ou público (vitrine)
let user = null;           // {name, role: 'dono'|'socio'|'admin', email?}
let view = "public";       // public | login | app | admin
let tab = "inicio";
let pub = { serviceId: null, date: null, time: null, vehicleType: "hatch", expandedDescriptions: [] };
let dashPeriod = "hoje";   // hoje | ontem | 7dias
let dashHide = false;      // olho do faturamento
let patioFilter = null;    // parafazer | servico | concluido | pago
let bootRefreshing = false; // pintou do cache e está atualizando em 2º plano

// ----- cache local de abertura (pinta instantâneo, atualiza em 2º plano) -----
// Público: vitrine anonimizada. Interno: só da conta que logou (ownerKey =
// uid do Firebase ou usuário demo), limpo no logout; admin nunca usa/grava.
const CACHE_PUBLIC_KEY = "rg-cache-public-v1";
const CACHE_INTERNAL_KEY = "rg-cache-internal-v1";
const CACHE_LAST_VIEW_KEY = "rg-last-view-v1";
const cacheRead = key => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { return null; } };
const cacheWrite = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} };
const cacheClearInternal = () => { try { localStorage.removeItem(CACHE_INTERNAL_KEY); } catch (e) {} };
function ownerKeyOf() {
  if (!user || user.role === "admin") return null;
  if (FB_ON && fb && fb.auth.currentUser) return fb.auth.currentUser.uid;
  return "demo:" + String(user.name || "").toLowerCase();
}
function cacheSavePublic() {
  if (!state || !state.settings || !Array.isArray(state.services)) return;
  cacheWrite(CACHE_PUBLIC_KEY, { at: Date.now(), state: clean(RG.publicShopData(state)) });
}
function cacheSaveInternal() {
  const ownerKey = ownerKeyOf();
  if (!ownerKey || !state || !state.settings) return;
  cacheWrite(CACHE_INTERNAL_KEY, { at: Date.now(), ownerKey, user: { name: user.name, role: user.role, email: user.email || "" }, license, state: clean(state) });
  cacheWrite(CACHE_LAST_VIEW_KEY, "app");
}
function hideBoot() { const el = document.getElementById("boot-splash"); if (el) el.remove(); }
// Falha de conexão/SDK no sistema real: erro amigável, nunca demonstração.
function renderBootError() {
  hideBoot(); bootRefreshing = false; view = "error";
  appEl().innerHTML = `
  <div class="wrap" style="max-width:440px">
    <div class="hero"><img src="assets/logo.svg" alt="Raian Garage"><h1>Raian Garage</h1></div>
    <div class="card" style="text-align:center">
      <h2>Sem conexão com o sistema</h2>
      <p style="margin:12px 0">Verifique a internet do aparelho e tente de novo. Seus dados estão salvos e nada foi alterado.</p>
      <p style="margin-top:16px"><button class="btn block" data-action="boot-retry">Tentar de novo</button></p>
    </div>
  </div>`;
}


const $ = sel => document.querySelector(sel);
const appEl = () => $("#app");
function toast(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
  $("#toast-root").appendChild(t); setTimeout(() => t.remove(), 4200);
}
function modal(html) {
  $("#modal-root").innerHTML = `<div class="modal-back" data-action="modal-back"><div class="modal" role="dialog">${html}</div></div>`;
}
function closeModal() { $("#modal-root").innerHTML = ""; }
const svcById = id => state.services.find(s => s.id === id);
// ----- instalar app (PWA) -----
let deferredInstallPrompt = null;
const isStandaloneApp = () => {
  try {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  } catch (e) { return false; }
};
const installBtnHtml = (cls = "btn ghost small") => isStandaloneApp() ? "" :
  `<button class="${cls}" data-action="install-app">📲 Instalar app</button>`;
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  deferredInstallPrompt = e;
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  toast("Raian Garage instalado 📲");
  if (view === "public") renderPublic();
  else if (view === "login") renderLogin();
  else if (view === "admin") renderAdmin();
  else if (view === "app" && state) renderApp();
});
async function installApp() {
  if (deferredInstallPrompt) {
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    promptEvent.prompt();
    const choice = await promptEvent.userChoice.catch(() => null);
    if (choice && choice.outcome === "accepted") return;
  }
  modal(`<h2>📲 Instalar o app</h2>
    <p style="margin:12px 0"><b>Android (Chrome):</b> toque no menu <b>⋮</b> do navegador e escolha <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</p>
    <p style="margin:12px 0"><b>iPhone (Safari):</b> toque em <b>Compartilhar</b> e escolha <b>Adicionar à Tela de Início</b>.</p>
    <p class="small muted">Se o atalho já estiver na tela inicial, o app já está instalado.</p>
    <p style="margin-top:14px"><button class="btn ghost block" data-action="modal-close">Fechar</button></p>`);
}

const isOwner = () => user && user.role === "dono";

// ----- persistência -----
function demoLoad() {
  try { const raw = localStorage.getItem(DEMO_KEY); if (raw) return JSON.parse(raw); } catch (e) {}
  const s = RG.seedState(); localStorage.setItem(DEMO_KEY, JSON.stringify(s)); return s;
}
const clean = o => JSON.parse(JSON.stringify(o)); // Firestore não aceita undefined
async function save() {
  cacheSaveInternal(); cacheSavePublic();
  if (!FB_ON) { localStorage.setItem(DEMO_KEY, JSON.stringify(state)); return; }
  try {
    const { doc, setDoc } = fb.fsM;
    await setDoc(doc(fb.db, "shop", "state"), { data: clean(state), updatedAt: new Date().toISOString() });
    // vitrine pública sempre em dia (sem dados de clientes)
    await setDoc(doc(fb.db, "shop", "public"), clean(RG.publicShopData(state)));
  } catch (e) { toast("Erro ao salvar: " + (e.message || e)); }
}
async function loadInternal() {
  if (!FB_ON) { state = demoLoad(); return; }
  const { doc, getDoc, collection, getDocs, query, orderBy } = fb.fsM;
  // estado + solicitações do link público em paralelo (coleção própria)
  const [snapR, qsR] = await Promise.allSettled([
    getDoc(doc(fb.db, "shop", "state")),
    getDocs(query(collection(fb.db, "booking_requests"), orderBy("createdAt", "desc")))
  ]);
  try {
    if (snapR.status !== "fulfilled") throw snapR.reason;
    const snap = snapR.value;
    if (snap.exists() && snap.data().data) state = snap.data().data;
    else { state = RG.seedState(); await save(); } // primeiro acesso: cria estrutura + vitrine
  } catch (e) { toast("Erro ao carregar dados: " + (e.message || e)); if (!bootRefreshing) state = RG.seedState(); return; }
  try {
    if (qsR.status !== "fulfilled") throw qsR.reason;
    const qs = qsR.value;
    const known = new Map(state.bookings.filter(b => b.remoteId).map(b => [b.remoteId, b]));
    qs.forEach(d => {
      const r = d.data();
      if (known.has(d.id)) { known.get(d.id).status = r.status; return; }
      state.bookings.unshift({
        id: uid(), remoteId: d.id, clientName: r.clientName, whatsapp: r.whatsapp, vehicle: r.vehicle,
        plate: r.plate || "", vehicleType: r.vehicleType || "", serviceId: r.serviceId, date: r.date, time: String(r.time).slice(0, 5),
        status: r.status, source: "link", createdAt: r.createdAt
      });
    });
  } catch (e) { /* sem solicitações legíveis: segue com o estado */ }
  cacheSaveInternal();
}
async function loadPublic() {
  publicError = false;
  if (!FB_ON) { state = demoLoad(); return; }
  try {
    const snap = await fb.fsM.getDoc(fb.fsM.doc(fb.db, "shop", "public"));
    if (!snap.exists()) throw new Error("vitrine ainda não publicada");
    const data = snap.data();
    state = { settings: Object.assign(RG.defaultSettings(), data.settings), services: data.services,
              bookings: data.bookings || [], orders: data.orders || [] };
    cacheSavePublic();
  } catch (e) {
    const cached = cacheRead(CACHE_PUBLIC_KEY);
    if (cached && cached.state && cached.state.settings) {
      state = { settings: Object.assign(RG.defaultSettings(), cached.state.settings), services: cached.state.services,
                bookings: cached.state.bookings || [], orders: cached.state.orders || [] };
      return;
    }
    publicError = true; // plano B: vitrine com dados da loja + botão WhatsApp
    state = { settings: RG.defaultSettings(), services: RG.seedServices(), bookings: [], orders: [] };
  }
}

// ----- tipo de veículo / preços por tipo (UI) -----
const vehicleTypeOptions = sel => VEHICLE_TYPES.map(t =>
  `<option value="${t.id}" ${sel === t.id ? "selected" : ""}>${t.icon} ${esc(t.label)}</option>`).join("");
function pricesByTypeFields(prefix, svc) {
  const byType = RG.cleanPricesByType(svc && svc.pricesByType);
  const n = Object.keys(byType).length;
  return `<details class="prices-by-type">
    <summary>🚗 Preços por tipo de veículo <span class="muted small">${n ? n + " tipo(s) com preço próprio" : "opcional — vazio usa o padrão"}</span></summary>
    <p class="small muted" style="margin:8px 0">Preencha só os tipos com valor diferente. Tipo vazio usa o preço padrão do serviço.</p>
    <div class="grid2">${VEHICLE_TYPES.map(t => `<div>
      <label>${t.icon} ${esc(t.label)} (R$)</label>
      <input id="${prefix}-${t.id}" inputmode="decimal" placeholder="Padrão" value="${byType[t.id] ?? ""}"></div>`).join("")}
    </div></details>`;
}
function readPricesByType(prefix) {
  const out = {};
  for (const t of VEHICLE_TYPES) {
    const el = $("#" + prefix + "-" + t.id);
    const v = el ? el.value.trim() : "";
    if (v !== "") { const n = Number(v.replace(",", ".")); if (Number.isFinite(n) && n >= 0) out[t.id] = n; }
  }
  return out;
}
const appliedPricesFor = (items, vehicleType) =>
  Object.fromEntries(items.map(id => [id, priceFor(svcById(id), vehicleType)]));

// ----- vitrine pública -----
function publicDays() {
  const out = [], today = new Date(); today.setHours(0, 0, 0, 0);
  for (let i = 0; i <= state.settings.windowDays; i++) {
    const d = new Date(today); d.setDate(d.getDate() + i); out.push(d);
  }
  return out;
}
function renderPublic() {
  hideBoot();
  const s = state.settings;
  if (!pub.serviceId) pub.serviceId = (state.services.find(x => x.active) || {}).id;
  const days = publicDays();
  if (!pub.date) { const first = days.find(d => s.openDays.includes(d.getDay())); pub.date = iso(first || days[0]); }
  const day = daySlots(state, pub.date, pub.serviceId);
  const dow = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const svcIco = { "lav-basica": "🚿", "lav-premium": "🫧", "cera": "✨", "plasticos": "🛡️", "interna": "🧽" };
  appEl().innerHTML = `
  ${DEMO_MODE ? `<div class="demo-banner">MODO DEMONSTRAÇÃO — dados de exemplo neste aparelho (?demo=1).</div>` : ""}
  <div class="wrap">
    <div class="hero">
      <div class="hero-logo"><img src="assets/logo.svg" alt="Raian Garage"></div>
      <h1>${esc(s.name)}</h1>
      <p class="hero-sub">${esc(s.subtitle)}</p>
      <div class="hero-info">
        <span>🕖 Sábado e domingo, ${esc(s.open)} às ${esc(s.close)} (almoço ${esc(s.lunchStart)}–${esc(s.lunchEnd)})</span>
        <span>📍 ${esc(s.address)}${s.cnpj ? ` · CNPJ ${esc(s.cnpj)}` : ""}</span>
      </div>
      <div class="hero-actions"><a class="btn btn-neon small" target="_blank" rel="noopener" href="${waLink(s.whatsapp, "Olá! Vim pelo link da Raian Garage.")}">💬 WhatsApp ${esc(fmtWhats(s.whatsapp))}</a> ${installBtnHtml("btn btn-outline-neon small")}</div>
    </div>
    ${publicError ? `<div class="card" style="border-color:var(--orange)">
      <b>⚠️ Agendamento online instável no momento.</b>
      <p class="small muted" style="margin:8px 0">Sem problema: agende direto pelo WhatsApp da loja.</p>
      <a class="btn block" target="_blank" rel="noopener" href="${waLink(s.whatsapp, "Olá! Quero agendar um horário na Raian Garage.")}">💬 Agendar pelo WhatsApp</a>
    </div>` : ""}
    <h2 class="step-title"><span class="step-num">1</span>Tipo do seu veículo</h2>
    <div class="vehicle-types">
      ${VEHICLE_TYPES.map(t => `<button class="vehicle-type ${pub.vehicleType === t.id ? "selected" : ""}"
        data-action="pub-vehicle-type" data-id="${t.id}"><span class="vt-ico">${t.icon}</span>${esc(t.label)}</button>`).join("")}
    </div>
    <h2 class="step-title"><span class="step-num">2</span>Escolha o serviço</h2>
    ${s.priceNotice ? `<p class="small muted">Tabela de preços em atualização — confirme o valor final pelo WhatsApp.</p>` : ""}
    <div class="services">
      ${state.services.filter(x => x.active).map(x => {
        const desc = serviceDescription(x);
        const preview = serviceDescriptionPreview(x);
        const expanded = pub.expandedDescriptions.includes(x.id);
        return `
        <article class="service-card ${pub.serviceId === x.id ? "selected" : ""}">
          <button class="service-main" data-action="pub-service" data-id="${x.id}" aria-pressed="${pub.serviceId === x.id}">
            <span class="service-ico">${svcIco[x.id] || "✨"}</span>
            <span class="service-info"><b>${esc(x.name)}</b>${desc ? `<span class="service-desc${expanded ? " expanded" : ""}">${esc(expanded ? desc : preview.text)}</span>` : ""}<span class="muted small">⏱ ${x.durationMin >= 60 ? (x.durationMin / 60) + "h" : x.durationMin + "min"}</span></span>
            <span class="price">${money(priceFor(x, pub.vehicleType))}</span>
          </button>
          ${preview.truncated ? `<button class="service-desc-toggle" data-action="pub-desc-toggle" data-id="${x.id}" aria-expanded="${expanded}">${expanded ? "Ver menos" : "Ver mais"}</button>` : ""}
        </article>`;
      }).join("")}
    </div>
    <h2 class="step-title"><span class="step-num">3</span>Escolha o dia</h2>
    <div class="days">
      ${days.map(d => { const di = iso(d); const closed = !s.openDays.includes(d.getDay()) || (s.blocked || []).some(b => b.date === di);
        return `<button class="day ${pub.date === di ? "selected" : ""} ${closed ? "closed" : ""}" data-action="pub-day" data-id="${di}">
          <span class="small">${dow[d.getDay()]}</span><b>${String(d.getDate()).padStart(2, "0")}</b><span class="small">${String(d.getMonth() + 1).padStart(2, "0")}</span></button>`; }).join("")}
    </div>
    <h2 class="step-title"><span class="step-num">4</span>Horário de entrada</h2>
    ${day.closed ? `<div class="card empty">${esc(day.reason)}</div>` : `
    <div class="slots">
      ${day.slots.map(sl => `<button class="slot ${pub.time === sl.time ? "selected" : ""}" ${sl.free ? "" : "disabled"}
        data-action="pub-time" data-id="${sl.time}">${sl.time}<small>${sl.free ? (sl.remaining === 1 ? "1 vaga" : sl.remaining + " vagas") : esc(sl.reason)}</small></button>`).join("")}
    </div>`}
    <h2 class="step-title"><span class="step-num">5</span>Seus dados</h2>
    <div class="card booking-card">
      <label>Nome</label><input id="bk-name" autocomplete="name" placeholder="Seu nome">
      <label>WhatsApp</label><input id="bk-whats" inputmode="tel" autocomplete="tel" placeholder="(84) 99999-9999">
      <label>Carro</label><input id="bk-vehicle" placeholder="Ex.: VW Polo">
      <label>Placa</label><input id="bk-plate" placeholder="ABC1D23" style="text-transform:uppercase">
      ${(() => { const sel = state.services.find(x => x.id === pub.serviceId); return sel
        ? `<p class="booking-summary">${esc(sel.name)} · ${esc(vehicleTypeLabel(pub.vehicleType))} · <b>${money(priceFor(sel, pub.vehicleType))}</b></p>` : ""; })()}
      <p style="margin-top:16px"><button class="btn btn-neon block btn-submit" data-action="pub-submit">Solicitar agendamento</button></p>
      <p class="small muted" style="margin-top:10px">A solicitação cai para a loja confirmar. Você recebe a confirmação pelo WhatsApp.</p>
    </div>
    <div class="public-footer">
      <span class="footer-line"></span>
      <button class="btn btn-outline-neon small" data-action="go-login">Área da loja (Raian / Ruan)</button>
      <p class="small muted">${esc(s.name)} · ${esc(s.subtitle)}</p>
    </div>
  </div>`;
}
async function submitBooking() {
  const name = $("#bk-name").value.trim(), whats = $("#bk-whats").value.replace(/\D/g, "");
  const vehicle = $("#bk-vehicle").value.trim(), plate = $("#bk-plate").value.trim().toUpperCase();
  if (!pub.serviceId || !pub.date || !pub.time) return toast("Escolha serviço, dia e horário.");
  const req = { clientName: name, whatsapp: whats, vehicle, plate, vehicleType: pub.vehicleType,
                serviceId: pub.serviceId, date: pub.date, time: pub.time };
  const v = RG.validateBookingRequest(state, req);
  if (!v.ok) { toast(v.error); if (/horário|Fechado/.test(v.error)) { pub.time = null; renderPublic(); } return; }
  const svc = svcById(pub.serviceId);
  const waFallback = () => modal(`<h2>⚠️ Não deu para enviar online</h2>
    <p style="margin:12px 0">A conexão falhou, mas seu horário não se perde: confirme direto no WhatsApp da loja.</p>
    <a class="btn block" target="_blank" rel="noopener" href="${waLink(state.settings.whatsapp,
      `Olá! Sou ${name}, quero agendar ${svc.name} (${vehicleTypeLabel(pub.vehicleType)}, ${money(priceFor(svc, pub.vehicleType))}) para ${fmtDate(pub.date)} às ${pub.time} (${vehicle}${plate ? ", placa " + plate : ""}).`)}">💬 Agendar pelo WhatsApp</a>
    <p style="margin-top:10px"><button class="btn ghost block" data-action="modal-close">Fechar</button></p>`);
  if (FB_ON) {
    try {
      await fb.fsM.addDoc(fb.fsM.collection(fb.db, "booking_requests"),
        Object.assign({}, req, { status: "pendente", createdAt: new Date().toISOString() }));
    } catch (e) { return waFallback(); }
  } else {
    state.bookings.unshift(Object.assign({ id: uid(), status: "pendente", source: "link",
      createdAt: new Date().toISOString() }, req));
    await save();
  }
  modal(`<h2>✅ Solicitação enviada!</h2>
    <p style="margin:12px 0">${esc(svc.name)} (${esc(vehicleTypeLabel(pub.vehicleType))}) — ${fmtDate(pub.date)} às ${pub.time} · <b>${money(priceFor(svc, pub.vehicleType))}</b>.<br>
    A Raian Garage confirma pelo seu WhatsApp em breve.</p>
    <a class="btn block" target="_blank" rel="noopener" href="${waLink(state.settings.whatsapp,
      `Olá! Sou ${name}, acabei de solicitar ${svc.name} (${vehicleTypeLabel(pub.vehicleType)}) para ${fmtDate(pub.date)} às ${pub.time} (${vehicle}).`)}">Avisar a loja no WhatsApp</a>
    <p style="margin-top:10px"><button class="btn ghost block" data-action="modal-close">Fechar</button></p>`);
  pub.time = null;
}

// ----- login -----
function renderLogin() {
  hideBoot();
  appEl().innerHTML = `
  ${DEMO_MODE ? `<div class="demo-banner">MODO DEMONSTRAÇÃO — usuários demo: raian / ruan, senha demo123</div>` : ""}
  <div class="wrap" style="max-width:440px">
    <div class="hero"><img src="assets/logo.svg" alt="Raian Garage"><h1>Área da loja</h1></div>
    <div class="card">
      <label>${DEMO_MODE ? "Usuário" : "E-mail"}</label>
      <input id="li-user" autocomplete="username" placeholder="${DEMO_MODE ? "raian ou ruan" : "raian@exemplo.com"}">
      <label>Senha</label>
      <div class="pass-wrap">
        <input id="li-pass" type="password" autocomplete="current-password">
        <button type="button" class="pass-eye" data-action="toggle-pass" aria-label="Mostrar senha" title="Mostrar senha">👁️</button>
      </div>
      <p style="margin-top:16px"><button class="btn block" data-action="do-login">Entrar</button></p>
      <p style="margin-top:10px"><button class="btn ghost block" data-action="go-public">← Voltar para agendamento</button></p>
      ${isStandaloneApp() ? "" : `<p style="margin-top:10px">${installBtnHtml("btn ghost block")}</p>`}
    </div>
  </div>`;
}
async function doLogin() {
  const u = $("#li-user").value.trim().toLowerCase(), p = $("#li-pass").value;
  if (!DEMO_MODE && !fb) return toast("Carregando o sistema… só um instante.");
  if (DEMO_MODE) {
    const found = DEMO_USERS[u];
    if (!found || found.pass !== p) return toast("Usuário ou senha incorretos.");
    user = { name: found.name, role: found.role };
    sessionStorage.setItem("rg-demo-user", u);
  } else {
    let cred;
    try { cred = await fb.authM.signInWithEmailAndPassword(fb.auth, u, p); }
    catch (error) {
      const code = error.code || "";
      const detail = code ? ` (${code})` : "";
      const credentialError = /auth\/(invalid-credential|wrong-password|user-not-found|invalid-email)/.test(code);
      return toast(credentialError
        ? "E-mail ou senha incorretos." + detail
        : "Não foi possível entrar: " + (error.message || "erro desconhecido") + detail);
    }
    const prof = await loadProfile(cred.user);
    if (!prof) { await fb.authM.signOut(fb.auth); return toast("Usuário sem perfil. Peça ao dono para cadastrar."); }
    user = { name: prof.name, role: prof.role, email: u };
  }
  if (user.role === "admin") { cacheClearInternal(); await loadLicense(); view = "admin"; cacheWrite(CACHE_LAST_VIEW_KEY, "admin"); renderAdmin(); return toast("Bem-vindo, " + user.name + "!"); }
  await Promise.all([loadLicense(), loadInternal()]);
  view = "app"; tab = "inicio"; cacheSaveInternal(); renderApp();
  if (RG.licenseStatus(license).status !== "vencido") toast("Bem-vindo, " + user.name + "!");
}
const DEMO_LICENSE_KEY = "raian-garage-demo-license";
async function loadLicense() {
  license = null;
  if (!FB_ON) {
    try { license = JSON.parse(localStorage.getItem(DEMO_LICENSE_KEY) || "null"); } catch (e) {}
    if (!license) license = { expiresAt: RG.addDaysIso(iso(new Date()), 10), plan: "mensal" };
    return;
  }
  try {
    const snap = await fb.fsM.getDoc(fb.fsM.doc(fb.db, "shop", "license"));
    if (snap.exists()) license = snap.data();
  } catch (e) { /* sem leitura => trata como ativo, não trava a loja */ }
}
async function loadProfile(fbUser) {
  try {
    const snap = await fb.fsM.getDoc(fb.fsM.doc(fb.db, "profiles", fbUser.uid));
    return snap.exists() ? snap.data() : null;
  } catch (e) { return null; }
}
async function saveLicense(expiresAt) {
  const next = { expiresAt, plan: (license && license.plan) || "mensal", updatedAt: new Date().toISOString() };
  if (!FB_ON) { license = next; localStorage.setItem(DEMO_LICENSE_KEY, JSON.stringify(next)); return true; }
  try {
    await fb.fsM.setDoc(fb.fsM.doc(fb.db, "shop", "license"), next);
    license = next; return true;
  } catch (e) { toast("Erro ao salvar validade: " + (e.message || e)); return false; }
}
// ----- controle do sistema (só David/admin; sem acesso à loja) -----
function renderAdmin() {
  hideBoot();
  const lic = RG.licenseStatus(license);
  const label = { ativo: "✅ Ativa", aviso: "⏳ Aviso de renovação", carencia: "⚠️ Em carência", vencido: "⛔ Bloqueada" }[lic.status];
  const days = lic.daysLeft === null ? "sem data de validade definida"
    : lic.daysLeft >= 0 ? `faltam ${lic.daysLeft} dia(s)`
    : lic.status === "carencia" ? `venceu há ${-lic.daysLeft} dia(s) · carência: ${lic.graceLeft} dia(s) restante(s)`
    : `venceu há ${-lic.daysLeft} dia(s)`;
  appEl().innerHTML = `
  ${DEMO_MODE ? `<div class="demo-banner">MODO DEMONSTRAÇÃO — validade de exemplo neste aparelho</div>` : ""}
  <div class="wrap" style="max-width:520px">
    <div class="hero"><div class="hero-logo"><img src="assets/logo.svg" alt="Raian Garage"></div>
      <h1>Controle do sistema</h1><p class="hero-sub">RAIAN GARAGE · OLÁ, ${esc(String(user.name).toUpperCase())}</p></div>
    <div class="card">
      <p class="muted small">Validade atual</p>
      <p style="font-size:1.6rem;font-weight:800" id="admin-expires" data-date="${lic.expiresAt || ""}">${lic.expiresAt ? fmtDate(lic.expiresAt) : "—"}</p>
      <p style="margin-top:6px"><b id="admin-status">${label}</b> <span class="muted">· ${days}</span></p>
      <p style="margin-top:16px"><button class="btn btn-neon block" data-action="admin-renew">🔄 Renovar +30 dias</button></p>
      <label>Definir data de validade</label>
      <div class="row"><input id="admin-date" type="date" value="${lic.expiresAt || ""}" class="grow">
      <button class="btn ghost" data-action="admin-set-date">Salvar data</button></div>
      <p style="margin-top:16px"><button class="btn danger block" data-action="admin-block">⛔ Bloquear agora</button></p>
      <p class="small muted" style="margin-top:10px">Bloquear trava só a área da loja. O link de agendamento dos clientes continua funcionando. Renovar desbloqueia.</p>
    </div>
    <div class="card">
      <h2>🔐 Trocar senha</h2>
      <p class="small muted" style="margin:8px 0">Se você entrou com a senha temporária, troque agora por uma sua.</p>
      <label>Senha atual (só se o sistema pedir)</label>
      <input id="admin-pass-current" type="password" autocomplete="current-password">
      <label>Nova senha</label>
      <input id="admin-pass-new" type="password" autocomplete="new-password">
      <label>Confirmar nova senha</label>
      <input id="admin-pass-confirm" type="password" autocomplete="new-password">
      <p style="margin-top:14px"><button class="btn block" data-action="admin-change-pass">Trocar senha</button></p>
    </div>
    <p style="margin-top:14px"><button class="btn ghost block" data-action="logout">Sair</button></p>
  </div>`;
}
async function adminChangePassword() {
  const cur = $("#admin-pass-current").value, nw = $("#admin-pass-new").value, cf = $("#admin-pass-confirm").value;
  if (!nw || nw.length < 6) return toast("A nova senha precisa de pelo menos 6 caracteres.");
  if (nw !== cf) return toast("A confirmação não bate com a nova senha.");
  if (!FB_ON) return toast("No modo demonstração a senha não muda (demo123).");
  const fbUser = fb.auth.currentUser;
  if (!fbUser) return toast("Sessão expirada. Saia e entre de novo.");
  try { await fb.authM.updatePassword(fbUser, nw); }
  catch (e) {
    if (!/requires-recent-login/.test(e.code || "")) return toast("Não deu para trocar: " + (e.message || e));
    if (!cur) return toast("Informe a senha atual para confirmar a troca.");
    try {
      const cred = fb.authM.EmailAuthProvider.credential(fbUser.email, cur);
      await fb.authM.reauthenticateWithCredential(fbUser, cred);
      await fb.authM.updatePassword(fbUser, nw);
    } catch (e2) { return toast("Senha atual incorreta ou erro ao trocar: " + (e2.message || e2)); }
  }
  toast("Senha trocada ✅ Use a nova no próximo acesso.");
  renderAdmin();
}
async function doLogout() {
  if (FB_ON) await fb.authM.signOut(fb.auth); else sessionStorage.removeItem("rg-demo-user");
  cacheClearInternal(); cacheWrite(CACHE_LAST_VIEW_KEY, "public");
  user = null; license = null; view = "public"; await loadPublic(); renderPublic();
}

// ----- área interna -----
const TABS = [
  ["inicio", "🏠", "Início"], ["patio", "🚗", "Pátio"], ["agenda", "📅", "Agenda"],
  ["ordens", "🧾", "Ordens"], ["clientes", "👥", "Clientes"], ["financeiro", "💰", "Financeiro"],
  ["relatorios", "📊", "Relatórios"], ["posvenda", "🔁", "Pós-venda"], ["servicos", "✨", "Serviços"],
  ["config", "⚙️", "Config"]
];
function renderApp() {
  hideBoot();
  const lic = RG.licenseStatus(license);
  if (lic.status === "vencido") {
    appEl().innerHTML = `
    <div class="wrap" style="max-width:440px">
      <div class="hero"><img src="assets/logo.svg" alt="Raian Garage"><h1>Assinatura vencida</h1></div>
      <div class="card" style="text-align:center">
        <p>A validade do sistema venceu em <b>${fmtDate(lic.expiresAt)}</b>.</p>
        <p style="margin-top:10px">Fale com o <b>David</b> para renovar e voltar a usar a área da loja. O agendamento dos clientes continua funcionando normalmente.</p>
        <p style="margin-top:16px"><button class="btn ghost block" data-action="logout">Sair</button></p>
      </div>
    </div>`;
    return;
  }
  const pending = state.bookings.filter(b => b.status === "pendente").length;
  appEl().innerHTML = `
  ${DEMO_MODE ? `<div class="demo-banner">MODO DEMONSTRAÇÃO — dados de exemplo neste aparelho</div>` : ""}
  ${lic.status === "aviso" ? `<div class="license-banner">⏳ Renovação do sistema em ${lic.daysLeft} dia(s) — fale com o David para renovar.</div>` : ""}
  ${lic.status === "carencia" ? `<div class="license-banner strong">⚠️ Assinatura vencida — período de carência: ${lic.graceLeft} dia(s) restante(s). Renove com o David.</div>` : ""}
  <header class="topbar">
    <img src="assets/logo.svg" alt="">
    <div class="grow"><b>Raian Garage</b><br><span class="small muted">${esc(user.name)} · ${user.role === "dono" ? "Dono" : "Funcionário/Sócio"}</span></div>
    ${pending ? `<span class="badge orange">${pending} solicitação(ões)</span>` : ""}
    ${installBtnHtml()}
    <button class="btn ghost small" data-action="logout">Sair</button>
  </header>
  <main class="wrap">${VIEWS[tab]()}</main>
  <nav class="bottomnav">
    <button class="nav-item ${tab === "inicio" ? "active" : ""}" data-action="tab" data-id="inicio"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/></svg></span><span class="nav-label">Início</span></button>
    <button class="nav-item ${tab === "patio" ? "active" : ""}" data-action="tab" data-id="patio"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 16.5v-3.2l1.7-4.6A2 2 0 0 1 7.6 7.4h8.8a2 2 0 0 1 1.9 1.3L20 13.3v3.2"/><path d="M4 16.5h16"/><circle cx="7.2" cy="16.5" r="1.7"/><circle cx="16.8" cy="16.5" r="1.7"/><path d="M5.7 12.8h12.6"/></svg></span><span class="nav-label">Pátio</span></button>
    <button class="nav-plus" data-action="new-order" aria-label="Nova ordem"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 4v16M4 12h16"/></svg></button>
    <button class="nav-item ${tab === "ordens" ? "active" : ""}" data-action="tab" data-id="ordens"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="5.5" y="4" width="13" height="17" rx="2"/><path d="M9 4.5h6"/><path d="M9 10h6M9 14h6M9 18h3.5"/></svg></span><span class="nav-label">OS</span></button>
    <button class="nav-item ${tab === "agenda" ? "active" : ""}" data-action="tab" data-id="agenda"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg></span><span class="nav-label">Agenda</span></button>
    <button class="nav-item ${["inicio","patio","ordens","agenda"].includes(tab) ? "" : "active"}" data-action="mais"><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg></span><span class="nav-label">Mais</span></button>
  </nav>`;
}
const todayIso = () => iso(new Date());
const monthOf = d => String(d).slice(0, 7);
function financeSum(filter) { return state.finance.filter(filter).reduce((a, f) => a + (f.kind === "receita" ? 1 : -1) * Number(f.value), 0); }

const VIEWS = {
  inicio() {
    const t = todayIso(), m = monthOf(t);
    const stats = RG.dashboardStats(state, dashPeriod);
    const monRev = financeSum(f => monthOf(f.date) === m && f.kind === "receita");
    const pend = state.bookings.filter(b => b.status === "pendente");
    const goalPct = Math.min(100, state.settings.goals.monthly ? monRev / state.settings.goals.monthly * 100 : 0);
    const periodLabel = { hoje: "de hoje", ontem: "de ontem", "7dias": "dos últimos 7 dias" }[dashPeriod];
    const counter = (id, ico, label, n) => `<button class="dash-counter" data-action="patio-filter" data-id="${id}">
      <span class="dash-counter-ico">${ico}</span><span class="dash-counter-label">${label}</span><b>${n}</b></button>`;
    return `<div class="dash-head"><div><h1 class="dash-title">Painel</h1>
      <p class="muted small">Visão geral da Raian Garage · Olá, ${esc(user.name)} 👋</p></div>
      <img class="dash-logo" src="assets/logo.svg" alt=""></div>
    <section class="dash-revenue">
      <div class="row"><span class="dash-revenue-label"><span class="dash-coin">$</span> Faturamento ${periodLabel}</span>
        <button class="dash-eye" data-action="dash-eye" aria-label="${dashHide ? "Mostrar" : "Ocultar"} faturamento">${dashHide ? "🙈" : "👁️"}</button></div>
      <div class="dash-revenue-value">${dashHide ? "R$ ••••••" : money(stats.revenue)}</div>
      <p class="dash-revenue-sub">Meta do mês: ${money(state.settings.goals.monthly)} · ${goalPct.toFixed(0)}% alcançado</p>
      <div class="dash-periods">
        ${[["hoje","Hoje"],["ontem","Ontem"],["7dias","Últimos 7 dias"]].map(([id,label]) =>
          `<button class="${dashPeriod === id ? "active" : ""}" data-action="dash-period" data-id="${id}">${label}</button>`).join("")}
      </div>
    </section>
    <div class="dash-actions">
      <button data-action="new-order"><span class="dash-action-ico">🧾</span>+ Nova OS</button>
      <button data-action="new-booking"><span class="dash-action-ico">📅</span>+ Novo Agendamento</button>
      <button data-action="new-quote"><span class="dash-action-ico">📋</span>+ Novo Orçamento</button>
    </div>
    <div class="dash-section-head"><h2><span class="dash-dot"></span>CARROS NO PÁTIO</h2>
      <button class="dash-seeall" data-action="tab" data-id="patio">Ver todos ›</button></div>
    <div class="dash-counters">
      ${counter("parafazer", "🚗", "Para fazer", stats.counts.parafazer)}
      ${counter("servico", "🔧", "Em serviço", stats.counts.servico)}
      ${counter("concluido", "✅", "Concluído", stats.counts.concluido)}
      ${counter("pago", "💲", "Pago", stats.counts.pago)}
    </div>
    <div class="dash-section-head"><h2><span class="dash-dot"></span>AGENDAMENTOS DE HOJE</h2>
      <button class="dash-seeall" data-action="tab" data-id="agenda">Ver todos ›</button></div>
    ${stats.todayOrders.length ? stats.todayOrders.map(o => `<button class="dash-appt" data-action="open-order" data-id="${o.id}">
        <span class="dash-appt-time">🕐 ${esc(o.time)}</span>
        <span class="dash-appt-info"><b>${esc(o.clientName)}</b><small>${esc(o.vehicle)}${o.plate ? " · " + esc(o.plate) : ""} · ${STATUS[o.status]}</small></span>
        <span class="dash-appt-arrow">›</span></button>`).join("")
      : `<div class="card empty">Nenhum carro agendado para hoje.</div>`}
    ${pend.length ? `<div class="dash-section-head"><h2><span class="dash-dot"></span>AGUARDANDO CONFIRMAÇÃO (${pend.length})</h2></div>${pend.map(bookingCard).join("")}` : ""}
    <p style="margin-top:16px"><button class="btn ghost block" data-action="share-link">🔗 Compartilhar link de agendamento</button></p>`;
  },
  patio() {
    const groups = {
      parafazer: ["Para fazer", ["aguardando"]],
      servico: ["Em serviço", ["lavando", "finalizando"]],
      concluido: ["Concluído", ["pronto"]],
      pago: ["Pago", ["entregue"]]
    };
    if (patioFilter && groups[patioFilter]) {
      const [label, statuses] = groups[patioFilter];
      const list = state.orders.filter(o => statuses.includes(o.status));
      return `<h1>🚗 Pátio</h1>
        <p class="row" style="margin:12px 0"><span class="badge orange">${label} · ${list.length}</span>
        <button class="btn ghost small" data-action="patio-clear">Ver pátio todo</button>
        <button class="btn small grow" data-action="new-order">➕ Nova ordem</button></p>
        ${list.length ? list.map(orderCard).join("") : `<div class="card empty">Nenhum carro aqui.</div>`}`;
    }
    const cols = ["aguardando", "lavando", "finalizando", "pronto"];
    return `<h1>🚗 Pátio</h1><p style="margin:12px 0"><button class="btn" data-action="new-order">➕ Nova ordem</button></p>` +
      cols.map(st => {
        const list = state.orders.filter(o => o.status === st);
        return `<div class="patio-col"><h2>${STATUS[st]} <span class="badge">${list.length}</span></h2>
          ${list.length ? list.map(orderCard).join("") : `<p class="muted small">Nenhum carro.</p>`}</div>`;
      }).join("");
  },
  agenda() {
    const pend = state.bookings.filter(b => b.status === "pendente");
    const conf = state.bookings.filter(b => b.status === "confirmada").sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const s = state.settings;
    return `<h1>📅 Agenda</h1>
    <p class="muted small" style="margin:8px 0">Sábado e domingo, ${s.open}–${s.close}, almoço ${s.lunchStart}–${s.lunchEnd}, ${s.capacity} carros ao mesmo tempo.</p>
    <h2>⏳ Solicitações pendentes (${pend.length})</h2>
    ${pend.length ? pend.map(bookingCard).join("") : `<div class="card empty">Nenhuma solicitação aguardando.</div>`}
    <h2>✅ Confirmadas</h2>
    ${conf.length ? conf.map(b => `<div class="card"><b>${esc(b.clientName)}</b> · ${esc(b.vehicle)} ${b.plate ? "(" + esc(b.plate) + ")" : ""}<br>
      <span class="muted small">${esc((svcById(b.serviceId) || {}).name || "")}${b.vehicleType ? " · " + esc(vehicleTypeLabel(b.vehicleType)) : ""} — ${fmtDate(b.date)} às ${b.time}</span></div>`).join("")
      : `<div class="card empty">Nada confirmado ainda.</div>`}`;
  },
  ordens() {
    const list = [...state.orders].sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    return `<h1>🧾 Ordens de serviço</h1><p style="margin:12px 0"><button class="btn" data-action="new-order">➕ Nova ordem / orçamento</button></p>
    ${list.length ? list.map(orderCard).join("") : `<div class="card empty">Nenhuma ordem ainda.</div>`}`;
  },
  clientes() {
    return `<h1>👥 Clientes</h1>
    <p style="margin:12px 0"><input id="cli-search" placeholder="Buscar nome, carro ou placa…" data-input="cli-search"></p>
    <div id="cli-list">${clientList("")}</div>
    <h2>Novo cliente</h2><div class="card booking-card">
      <label>Nome</label><input id="nc-name"><label>WhatsApp</label><input id="nc-whats" inputmode="tel">
      <label>Carro</label><input id="nc-vehicle"><label>Placa</label><input id="nc-plate" style="text-transform:uppercase">
      <label>Tipo do veículo</label><select id="nc-vehicle-type">${vehicleTypeOptions("hatch")}</select>
      <p style="margin-top:14px"><button class="btn block" data-action="add-client">Cadastrar</button></p></div>`;
  },
  financeiro() {
    const m = monthOf(todayIso());
    const entries = [...state.finance].sort((a, b) => b.date.localeCompare(a.date));
    const commissions = {};
    for (const o of state.orders) if (o.status === "entregue" && monthOf(o.date) === m)
      commissions[o.employee || "—"] = (commissions[o.employee || "—"] || 0) + orderCommission(state, o);
    return `<h1>💰 Financeiro</h1>
    <div class="grid2" style="margin-top:14px">
      <div class="kpi"><span>Saldo do mês</span><b>${money(financeSum(f => monthOf(f.date) === m))}</b></div>
      <div class="kpi"><span>Saldo geral</span><b>${money(financeSum(() => true))}</b></div>
    </div>
    <h2>Comissões do mês</h2>
    <div class="card">${Object.keys(commissions).length
      ? Object.entries(commissions).map(([n, v]) => `<div class="row"><span class="grow">${esc(n)}</span><b>${money(v)}</b></div>`).join("")
      : `<span class="muted">Nenhuma ordem entregue este mês.</span>`}
      <p class="small muted" style="margin-top:8px">Comissão por serviço (geral ${state.settings.generalCommission}% de reserva).</p></div>
    <h2>Lançamento manual</h2><div class="card">
      <label>Tipo</label><select id="fin-kind"><option value="receita">Receita</option><option value="despesa">Despesa</option></select>
      <label>Descrição</label><input id="fin-desc"><label>Valor (R$)</label><input id="fin-value" inputmode="decimal">
      <label>Data</label><input id="fin-date" type="date" value="${todayIso()}">
      <p style="margin-top:14px"><button class="btn block" data-action="add-finance">Lançar</button></p></div>
    <h2>Histórico</h2>
    ${entries.length ? `<div class="card"><table><tr><th>Data</th><th>Descrição</th><th class="num">Valor</th><th></th></tr>
      ${entries.map(f => `<tr><td>${fmtDate(f.date)}</td><td>${esc(f.desc)}${f.example ? ' <span class="badge">exemplo</span>' : ""}</td>
        <td class="num" style="color:${f.kind === "receita" ? "var(--green)" : "var(--red)"}">${f.kind === "receita" ? "+" : "−"} ${money(f.value)}</td>
        <td>${isOwner() ? `<button class="btn ghost small" data-action="del-finance" data-id="${f.id}">🗑</button>` : ""}</td></tr>`).join("")}
      </table></div>` : `<div class="card empty">Nenhum lançamento.</div>`}`;
  },
  relatorios() {
    const byService = {}, byMonth = {};
    for (const o of state.orders) if (o.status === "entregue") {
      byMonth[monthOf(o.date)] = (byMonth[monthOf(o.date)] || 0) + orderTotal(state, o);
      for (const id of o.items) byService[id] = (byService[id] || 0) + 1;
    }
    const maxM = Math.max(1, ...Object.values(byMonth));
    return `<h1>📊 Relatórios</h1>
    <h2>Receita por mês (ordens entregues)</h2><div class="card">
      ${Object.keys(byMonth).length ? Object.entries(byMonth).sort().map(([m, v]) =>
        `<div style="margin-bottom:10px"><div class="row"><span class="grow">${m}</span><b>${money(v)}</b></div>
         <div class="progress"><i style="width:${v / maxM * 100}%"></i></div></div>`).join("")
        : `<span class="muted">Sem ordens entregues ainda.</span>`}</div>
    <h2>Serviços mais feitos</h2><div class="card">
      ${Object.keys(byService).length ? Object.entries(byService).sort((a, b) => b[1] - a[1]).map(([id, n]) =>
        `<div class="row"><span class="grow">${esc((svcById(id) || {}).name || id)}</span><span class="badge orange">${n}x</span></div>`).join("")
        : `<span class="muted">Nada por aqui ainda.</span>`}</div>
    <h2>Metas</h2><div class="card">
      <p>Diária: <b>${money(state.settings.goals.daily)}</b> · Mensal: <b>${money(state.settings.goals.monthly)}</b></p>
      ${isOwner() ? `<label>Meta diária (R$)</label><input id="goal-daily" inputmode="decimal" value="${state.settings.goals.daily}">
      <label>Meta mensal (R$)</label><input id="goal-monthly" inputmode="decimal" value="${state.settings.goals.monthly}">
      <p style="margin-top:12px"><button class="btn block" data-action="save-goals">Salvar metas</button></p>` : ""}</div>`;
  },
  posvenda() {
    const done = new Set(state.followupsDone || []);
    const list = state.orders.filter(o => o.status === "entregue" && !done.has(o.id));
    return `<h1>🔁 Pós-venda</h1><p class="muted small" style="margin:8px 0">Clientes que já retiraram o carro — mande um retorno e convide para a próxima lavagem.</p>
    ${list.length ? list.map(o => `<div class="card"><b>${esc(o.clientName)}</b> · ${esc(o.vehicle)}<br>
      <span class="muted small">Entregue em ${fmtDate(o.date)} — ${o.items.map(id => esc((svcById(id) || {}).name || "")).join(", ")}</span>
      <div class="row" style="margin-top:12px">
        <a class="btn small grow" target="_blank" rel="noopener" href="${waLink(o.whatsapp,
          `Olá, ${o.clientName}! Aqui é da Raian Garage. Como ficou o carro depois do serviço? Quando quiser agendar a próxima, é só chamar. 🚗✨`)}">💬 Chamar no WhatsApp</a>
        <button class="btn ghost small" data-action="followup-done" data-id="${o.id}">Feito ✓</button></div></div>`).join("")
      : `<div class="card empty">Nenhum retorno pendente.</div>`}`;
  },
  servicos() {
    return `<h1>✨ Serviços e preços</h1>
    ${state.settings.priceNotice ? `<p class="small muted" style="margin:8px 0">Preços fictícios por enquanto — a vitrine avisa "tabela em atualização".</p>` : ""}
    ${state.services.map(sv => `<div class="card">
      <div class="row"><b class="grow">${esc(sv.name)}</b><span class="muted small">padrão</span><span class="price">${money(sv.price)}</span>
      ${sv.active ? `<span class="badge green">ativo</span>` : `<span class="badge red">oculto</span>`}</div>
      <p class="muted small">⏱ ${sv.durationMin}min · comissão ${sv.commission === null || sv.commission === undefined ? state.settings.generalCommission + "% (geral)" : sv.commission + "%"}</p>
      ${isOwner() ? `<div class="grid2">
        <div><label>Preço (R$)</label><input id="svc-price-${sv.id}" inputmode="decimal" value="${sv.price}"></div>
        <div><label>Duração (min)</label><input id="svc-dur-${sv.id}" inputmode="numeric" value="${sv.durationMin}"></div>
        <div><label>Comissão % (vazio = geral)</label><input id="svc-com-${sv.id}" inputmode="decimal" value="${sv.commission ?? ""}"></div>
        <div><label>Nome</label><input id="svc-name-${sv.id}" value="${esc(sv.name)}"></div></div>
      <label>Descrição (aparece na vitrine)</label>
      <textarea class="svc-desc-input" id="svc-desc-${sv.id}" rows="6" maxlength="${SERVICE_DESCRIPTION_MAX}" data-desc-count="svc-desc-count-${sv.id}" placeholder="Descrição do serviço (até ${SERVICE_DESCRIPTION_MAX} caracteres)">${esc(serviceDescription(sv))}</textarea>
      <div class="char-count" id="svc-desc-count-${sv.id}">${serviceDescription(sv).length}/${SERVICE_DESCRIPTION_MAX}</div>
      ${pricesByTypeFields("svc-pt-" + sv.id, sv)}
      <div class="row" style="margin-top:12px">
        <button class="btn small grow" data-action="save-service" data-id="${sv.id}">Salvar</button>
        <button class="btn ghost small" data-action="toggle-service" data-id="${sv.id}">${sv.active ? "Ocultar" : "Mostrar"}</button></div>` : ""}
    </div>`).join("")}
    ${isOwner() ? `<h2>Novo serviço</h2><div class="card booking-card">
      <label>Nome</label><input id="ns-name">
      <label>Descrição (opcional, aparece na vitrine)</label><textarea class="svc-desc-input" id="ns-desc" rows="6" maxlength="${SERVICE_DESCRIPTION_MAX}" data-desc-count="ns-desc-count" placeholder="Descrição do serviço (até ${SERVICE_DESCRIPTION_MAX} caracteres)"></textarea>
      <div class="char-count" id="ns-desc-count">0/${SERVICE_DESCRIPTION_MAX}</div>
      <label>Preço (R$)</label><input id="ns-price" inputmode="decimal">
      <label>Duração (min)</label><input id="ns-dur" inputmode="numeric" value="60">
      ${pricesByTypeFields("ns-pt", null)}
      <p style="margin-top:14px"><button class="btn block" data-action="add-service">Adicionar</button></p></div>
    <div class="card"><label>Comissão geral de reserva (%)</label>
      <input id="gen-com" inputmode="decimal" value="${state.settings.generalCommission}">
      <label class="checkline"><input type="checkbox" id="price-notice" ${state.settings.priceNotice ? "checked" : ""}> Avisar "tabela em atualização" na vitrine</label>
      <p style="margin-top:12px"><button class="btn block" data-action="save-commission">Salvar</button></p></div>` : ""}`;
  },
  config() {
    if (!isOwner()) return `<div class="card empty">Só o dono acessa as configurações.</div>`;
    const s = state.settings;
    const dow = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
    return `<h1>⚙️ Configurações da loja</h1><div class="card booking-card">
      <label>Nome</label><input id="cf-name" value="${esc(s.name)}">
      <label>WhatsApp da loja</label><input id="cf-whats" inputmode="tel" value="${esc(s.whatsapp)}">
      <label>Endereço</label><input id="cf-address" value="${esc(s.address)}">
      <label>CNPJ (opcional — vazio não aparece)</label><input id="cf-cnpj" value="${esc(s.cnpj)}">
      <label>E-mail (opcional)</label><input id="cf-email" value="${esc(s.email)}">
      <h2>Horários e vagas</h2>
      <div class="row wrapflex">${dow.map((d, i) => `<label class="checkline" style="border:none;padding:4px 0">
        <input type="checkbox" id="cf-day-${i}" ${s.openDays.includes(i) ? "checked" : ""}> ${d}</label>`).join("")}</div>
      <div class="grid2">
        <div><label>Abre</label><input id="cf-open" type="time" value="${s.open}"></div>
        <div><label>Fecha</label><input id="cf-close" type="time" value="${s.close}"></div>
        <div><label>Almoço início</label><input id="cf-lunch1" type="time" value="${s.lunchStart}"></div>
        <div><label>Almoço fim</label><input id="cf-lunch2" type="time" value="${s.lunchEnd}"></div>
        <div><label>Carros ao mesmo tempo</label><input id="cf-cap" inputmode="numeric" value="${s.capacity}"></div>
        <div><label>Grade (min)</label><input id="cf-slot" inputmode="numeric" value="${s.slotMinutes}"></div>
        <div><label>Antecedência mínima (min)</label><input id="cf-adv" inputmode="numeric" value="${s.minAdvanceMin}"></div>
        <div><label>Janela de agendamento (dias)</label><input id="cf-window" inputmode="numeric" value="${s.windowDays}"></div>
      </div>
      <p style="margin-top:16px"><button class="btn block" data-action="save-settings">Salvar configurações</button></p></div>
    <h2>Bloquear um dia</h2><div class="card">
      <label>Data</label><input id="blk-date" type="date"><label>Motivo</label><input id="blk-reason" placeholder="Ex.: feriado">
      <p style="margin-top:12px"><button class="btn ghost block" data-action="add-block">Bloquear dia</button></p>
      ${(s.blocked || []).map((b, i) => `<div class="row" style="margin-top:8px"><span class="grow">${fmtDate(b.date)} ${b.reason ? "— " + esc(b.reason) : ""}</span>
        <button class="btn ghost small" data-action="del-block" data-id="${i}">Desbloquear</button></div>`).join("")}</div>
    <h2>Equipe e acessos</h2><div class="card">
      <p><b>Raian</b> — Dono (tudo, inclusive configurações e exclusões)</p>
      <p style="margin-top:6px"><b>Ruan</b> — Funcionário/Sócio (vê financeiro, relatórios, metas e comissões)</p>
      <p class="small muted" style="margin-top:10px">${FB_ON
        ? "Usuários e senhas são gerenciados no Firebase (Authentication → Users) e o papel na coleção profiles do Firestore. Ver README."
        : "No modo demonstração: raian/ruan, senha demo123. No Firebase, cada um terá e-mail e senha próprios (README)."}</p></div>
    <h2>Dados de exemplo</h2><div class="card">
      <p class="small muted">Remove clientes, solicitações, ordens e lançamentos marcados como exemplo, sem apagar serviços, horários nem a estrutura.</p>
      <p style="margin-top:12px"><button class="btn danger block" data-action="clear-examples">Limpar dados de exemplo</button></p></div>`;
  }
};

function bookingCard(b) {
  const svc = svcById(b.serviceId) || {};
  return `<div class="card">
    <div class="row"><b class="grow">${esc(b.clientName)}${b.example ? ' <span class="badge">exemplo</span>' : ""}</b><span class="badge orange">pendente</span></div>
    <p class="muted small" style="margin-top:6px">🚗 ${esc(b.vehicle)} ${b.plate ? "(" + esc(b.plate) + ")" : ""}${b.vehicleType ? " · " + esc(vehicleTypeLabel(b.vehicleType)) : ""}<br>
    ✨ ${esc(svc.name || "")} · <b class="orange">${money(priceFor(svc, b.vehicleType))}</b> · 📅 ${fmtDate(b.date)} às ${b.time}<br>💬 ${esc(fmtWhats(b.whatsapp))}</p>
    <div class="row" style="margin-top:12px">
      <button class="btn small grow" data-action="confirm-booking" data-id="${b.id}">✅ Confirmar</button>
      <button class="btn ghost small grow" data-action="reject-booking" data-id="${b.id}">Recusar</button>
    </div></div>`;
}
function orderCard(o) {
  const next = { aguardando: "lavando", lavando: "finalizando", finalizando: "pronto", pronto: "entregue" }[o.status];
  return `<div class="card">
    <div class="row"><b class="grow">${esc(o.vehicle)} ${o.plate ? "(" + esc(o.plate) + ")" : ""}${o.example ? ' <span class="badge">exemplo</span>' : ""}</b>
    <span class="badge ${o.status === "pronto" ? "green" : o.status === "entregue" ? "blue" : "orange"}">${STATUS[o.status]}</span></div>
    <p class="muted small" style="margin-top:6px">👤 ${esc(o.clientName)}${o.vehicleType ? " · " + esc(vehicleTypeLabel(o.vehicleType)) : ""} · 📅 ${fmtDate(o.date)} às ${o.time} · responsável: ${esc(o.employee || "—")}<br>
    ✨ ${o.items.map(id => esc((svcById(id) || {}).name || "")).join(", ")} · <b class="orange">${money(orderTotal(state, o))}</b></p>
    <div class="row wrapflex" style="margin-top:12px">
      ${next ? `<button class="btn small" data-action="advance-order" data-id="${o.id}">▶ ${STATUS[next]}</button>` : ""}
      <button class="btn ghost small" data-action="open-order" data-id="${o.id}">Abrir / checklist</button>
      <a class="btn ghost small" target="_blank" rel="noopener" href="${waLink(o.whatsapp,
        o.status === "pronto" ? `Olá, ${o.clientName}! Seu carro está pronto aqui na Raian Garage. 🚗✨`
          : `Olá, ${o.clientName}! Aqui é da Raian Garage, sobre o seu carro (${o.vehicle}).`)}">💬 WhatsApp</a>
    </div></div>`;
}
function clientList(q) {
  const list = state.clients.filter(c => !q || JSON.stringify(c).toLowerCase().includes(q.toLowerCase()));
  if (!list.length) return `<div class="card empty">Nenhum cliente encontrado.</div>`;
  return list.map(c => {
    const hist = state.orders.filter(o => o.clientName === c.name);
    return `<div class="card"><b>${esc(c.name)}${c.example ? ' <span class="badge">exemplo</span>' : ""}</b>
      <p class="muted small">💬 ${esc(fmtWhats(c.whatsapp))}<br>
      🚗 ${(c.vehicles || []).map(v => esc(v.model) + (v.plate ? " (" + esc(v.plate) + ")" : "") + (v.type ? " · " + esc(vehicleTypeLabel(v.type)) : "")).join(", ") || "—"}<br>
      🧾 ${hist.length} ordem(ns)${hist.length ? " · última em " + fmtDate(hist[hist.length - 1].date) : ""}</p>
      <div class="row" style="margin-top:10px">
        <a class="btn ghost small" target="_blank" rel="noopener" href="${waLink(c.whatsapp, `Olá, ${c.name}! Aqui é da Raian Garage.`)}">💬 WhatsApp</a>
        ${isOwner() ? `<button class="btn ghost small" data-action="del-client" data-id="${c.id}">🗑 Excluir</button>` : ""}
      </div></div>`;
  }).join("");
}

// ----- ordem / checklist / PDF -----
function newOrderModal(kind = "os") {
  const titles = { os: "➕ Nova OS", agendamento: "📅 Novo agendamento", orcamento: "📋 Novo orçamento" };
  const createLabels = { os: "Criar ordem", agendamento: "Agendar", orcamento: "Criar orçamento" };
  modal(`<h2>${titles[kind] || titles.os}</h2>
    <label>Cliente</label><input id="no-name"><label>WhatsApp</label><input id="no-whats" inputmode="tel">
    <label>Carro</label><input id="no-vehicle"><label>Placa</label><input id="no-plate" style="text-transform:uppercase">
    <label>Tipo do veículo</label><select id="no-vehicle-type">${vehicleTypeOptions("hatch")}</select>
    <label>Data</label><input id="no-date" type="date" value="${todayIso()}">
    <label>Hora de entrada</label><input id="no-time" type="time" value="08:00">
    <label>Responsável</label><select id="no-emp"><option>Raian</option><option>Ruan</option></select>
    <h2>Serviços</h2>
    ${state.services.filter(s => s.active).map(s => `<label class="checkline">
      <input type="checkbox" class="no-item" value="${s.id}"> <span class="grow">${esc(s.name)}</span> <b class="orange no-item-price" data-id="${s.id}">${money(priceFor(s, "hatch"))}</b></label>`).join("")}
    <label>Desconto (R$)</label><input id="no-discount" inputmode="decimal" value="0">
    <p class="booking-summary" id="no-total">Total: <b>${money(0)}</b></p>
    <div class="row" style="margin-top:16px">
      <button class="btn ghost grow" data-action="modal-close">Voltar</button>
      <button class="btn grow" data-action="create-order">${createLabels[kind] || createLabels.os}</button></div>`);
}
function updateNewOrderPrices() {
  const typeEl = $("#no-vehicle-type"); if (!typeEl) return;
  const type = typeEl.value;
  document.querySelectorAll(".no-item-price").forEach(el => {
    el.textContent = money(priceFor(svcById(el.dataset.id), type));
  });
  const items = [...document.querySelectorAll(".no-item:checked")].map(x => x.value);
  const discount = Number(($("#no-discount") || {}).value?.replace(",", ".")) || 0;
  const total = Math.max(0, items.reduce((a, id) => a + priceFor(svcById(id), type), 0) - discount);
  const totEl = $("#no-total");
  if (totEl) totEl.innerHTML = `Total (${esc(vehicleTypeLabel(type))}): <b>${money(total)}</b>`;
}
const photoCache = {};
async function photoUrl(p) {
  if (typeof p === "string") p = { id: p };
  if (p.url) return p.url; // demo / legado
  if (p.id && FB_ON) {
    if (photoCache[p.id]) return photoCache[p.id];
    try {
      const snap = await fb.fsM.getDoc(fb.fsM.doc(fb.db, "photos", p.id));
      const u = snap.exists() ? (snap.data().dataUrl || "") : "";
      if (u) photoCache[p.id] = u;
      return u;
    } catch (e) { return ""; }
  }
  return "";
}
async function openOrder(id) {
  const o = state.orders.find(x => x.id === id); if (!o) return;
  o.checklist = o.checklist || { notes: "", photos: [] };
  o.checklist.photos = o.checklist.photos || [];
  o.checklist.damages = o.checklist.damages || {};
  o.checklist.customDamages = Array.isArray(o.checklist.customDamages) ? o.checklist.customDamages : [];
  const dmg = RG.damageSummary(o.checklist);
  const photos = [];
  for (const p of o.checklist.photos) photos.push(await photoUrl(p));
  modal(`<div class="row"><h2 class="grow">🧾 ${esc(o.vehicle)} ${o.plate ? "(" + esc(o.plate) + ")" : ""}</h2>
    <span class="badge orange">${STATUS[o.status]}</span></div>
    <p class="muted small">👤 ${esc(o.clientName)} · 💬 ${esc(fmtWhats(o.whatsapp))}${o.vehicleType ? " · " + esc(vehicleTypeLabel(o.vehicleType)) : ""} · 📅 ${fmtDate(o.date)} às ${o.time}<br>
    ✨ ${o.items.map(i => esc((svcById(i) || {}).name || "")).join(", ")} · <b class="orange">${money(orderTotal(state, o))}</b>
    · comissão ${money(orderCommission(state, o))} (${esc(o.employee || "—")})</p>
    <div class="row" style="margin-top:16px">
      <h2 class="grow" style="margin:0">🔍 Checklist de avarias</h2>
      <span class="badge orange" id="ck-damage-count">${dmg.count ? "⚠️ " + dmg.count + (dmg.count === 1 ? " avaria" : " avarias") : "Nenhuma avaria"}</span>
    </div>
    <p class="small muted">Marque o que o carro já tinha na entrada, por lugar do carro.</p>
    <div class="damage-card">
    ${RG.DAMAGE_CATEGORIES.map(cat => `
      <p class="damage-cat">${esc(cat.name)}</p>
      ${cat.items.map(item => `<label class="damage-line">
        <input type="checkbox" class="dmg-check" data-damage="${esc(item)}" ${o.checklist.damages[item] ? "checked" : ""}>
        <span class="grow">${esc(item)}</span></label>`).join("")}`).join("")}
      <div id="ck-custom-list"></div>
      <div class="damage-add">
        <input id="ck-damage-custom" maxlength="80" placeholder="Adicionar avaria personalizada">
        <button class="btn damage-add-btn" id="ck-damage-add" aria-label="Adicionar avaria personalizada">+</button>
      </div>
    </div>
    <label>Observações</label>
    <textarea id="ck-notes" rows="3" placeholder="Ex.: risco no para-choque traseiro">${esc(o.checklist.notes || "")}</textarea>
    <h2>📸 Fotos do checklist</h2>
    <p class="small muted">Foto tirada na hora, pela câmera — prova do estado do carro na entrada.</p>
    <div class="photos">${photos.map(u => u ? `<img src="${u}" alt="Foto do checklist">` : "").join("")}</div>
    <p style="margin-top:12px">
      <label class="btn block" for="ck-photo">📷 Tirar foto agora</label>
      <input id="ck-photo" type="file" accept="image/*" capture="environment" data-order="${o.id}" style="display:none">
    </p>
    <div class="row wrapflex" style="margin-top:16px">
      <button class="btn ghost grow" data-action="modal-close">Fechar</button>
      <button class="btn ghost grow" data-action="print-order" data-id="${o.id}">🖨 PDF / imprimir</button>
      ${isOwner() && o.status !== "cancelada" ? `<button class="btn danger grow" data-action="cancel-order" data-id="${o.id}">Cancelar ordem</button>` : ""}
    </div>`);
  $("#ck-notes").addEventListener("change", async e => { o.checklist.notes = e.target.value; await save(); toast("Observações salvas."); });
  const updateDamageCount = () => {
    const n = RG.damageSummary(o.checklist).count;
    const badge = $("#ck-damage-count");
    if (badge) badge.textContent = n ? "⚠️ " + n + (n === 1 ? " avaria" : " avarias") : "Nenhuma avaria";
  };
  const renderCustomDamages = () => {
    const box = $("#ck-custom-list"); if (!box) return;
    box.innerHTML = o.checklist.customDamages.length
      ? `<p class="damage-cat">Outras avarias</p>` + o.checklist.customDamages.map(t => `
        <div class="damage-line marked">
          <span class="damage-box" aria-hidden="true">✓</span>
          <span class="grow">${esc(t)}</span>
          <button class="damage-remove" data-remove-damage="${esc(t)}" aria-label="Remover avaria ${esc(t)}">✕</button>
        </div>`).join("")
      : "";
    box.querySelectorAll("[data-remove-damage]").forEach(btn =>
      btn.addEventListener("click", async () => {
        RG.removeCustomDamage(o.checklist, btn.dataset.removeDamage);
        renderCustomDamages(); updateDamageCount(); await save();
      }));
  };
  renderCustomDamages();
  document.querySelectorAll(".dmg-check").forEach(el => el.addEventListener("change", async () => {
    RG.setDamage(o.checklist, el.dataset.damage, el.checked);
    updateDamageCount(); await save();
  }));
  const addCustom = async () => {
    const inp = $("#ck-damage-custom");
    if (!RG.addCustomDamage(o.checklist, inp.value)) {
      if (inp.value.trim()) toast("Essa avaria já está na lista.");
      return;
    }
    inp.value = "";
    // Se o texto era um item padrão, reflete no checkbox dele.
    document.querySelectorAll(".dmg-check").forEach(el =>
      el.checked = !!o.checklist.damages[el.dataset.damage]);
    renderCustomDamages(); updateDamageCount(); await save();
    toast("Avaria registrada ✅");
  };
  $("#ck-damage-add").addEventListener("click", addCustom);
  $("#ck-damage-custom").addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); addCustom(); }
  });
  $("#ck-photo").addEventListener("change", e => handlePhoto(o, e.target.files[0]));
}
async function handlePhoto(order, file) {
  if (!file) return;
  toast("Salvando foto…");
  const dataUrl = await compressImage(file);
  if (!dataUrl) return toast("Não consegui ler essa foto. Tente de novo.");
  if (FB_ON) {
    // Foto comprimida no Firestore (coleção photos): sem Storage/plano pago.
    // A ordem guarda só o id; a imagem é carregada ao abrir o checklist.
    try {
      const id = uid() + Date.now().toString(36);
      await fb.fsM.setDoc(fb.fsM.doc(fb.db, "photos", id),
        { dataUrl, orderId: order.id, createdAt: new Date().toISOString() });
      photoCache[id] = dataUrl;
      order.checklist.photos.push({ id, at: new Date().toISOString() });
    } catch (e) { return toast("Erro ao salvar foto: " + (e.message || e)); }
  } else {
    order.checklist.photos.push({ url: dataUrl, at: new Date().toISOString() });
  }
  await save(); toast("Foto salva no checklist ✅"); openOrder(order.id);
}
function compressImage(file) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      let maxSide = 1280, quality = 0.7, out = "";
      for (let i = 0; i < 6; i++) {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        out = c.toDataURL("image/jpeg", quality);
        if (out.length < 700 * 1024) break; // alvo <700KB (limite doc Firestore: 1MB)
        maxSide = Math.round(maxSide * 0.8); quality = Math.max(0.45, quality - 0.08);
      }
      resolve(out);
    };
    img.onerror = () => resolve("");
    img.src = URL.createObjectURL(file);
  });
}
async function printOrder(id) {
  const o = state.orders.find(x => x.id === id); if (!o) return;
  const s = state.settings;
  const printPhotos = [];
  for (const p of ((o.checklist || {}).photos || [])) { const u = await photoUrl(p); if (u) printPhotos.push(u); }
  let el = document.querySelector(".print-area");
  if (!el) { el = document.createElement("div"); el.className = "print-area"; document.body.appendChild(el); }
  el.innerHTML = `
    <div class="head"><img src="assets/logo.svg" alt=""><div>
      <h1>${esc(s.name)}</h1><p>${esc(s.subtitle)}<br>${esc(s.address)}<br>WhatsApp ${esc(fmtWhats(s.whatsapp))}${s.cnpj ? "<br>CNPJ " + esc(s.cnpj) : ""}${s.email ? "<br>" + esc(s.email) : ""}</p></div></div>
    <h2 style="margin:20px 0 8px">Ordem de serviço</h2>
    <p><b>Cliente:</b> ${esc(o.clientName)} · <b>WhatsApp:</b> ${esc(fmtWhats(o.whatsapp))}<br>
    <b>Veículo:</b> ${esc(o.vehicle)} ${o.plate ? "(" + esc(o.plate) + ")" : ""}${o.vehicleType ? " · <b>Tipo:</b> " + esc(vehicleTypeLabel(o.vehicleType)) : ""} · <b>Data:</b> ${fmtDate(o.date)} às ${o.time} · <b>Status:</b> ${STATUS[o.status]}</p>
    <table style="margin-top:14px"><tr><th>Serviço</th><th class="num">Valor</th></tr>
    ${o.items.map(i => { const sv = svcById(i) || {}; return `<tr><td>${esc(sv.name || "")}</td><td class="num">${money(RG.orderItemPrice(state, o, i))}</td></tr>`; }).join("")}
    ${o.discount ? `<tr><td>Desconto</td><td class="num">− ${money(o.discount)}</td></tr>` : ""}
    <tr><td><b>Total</b></td><td class="num"><b>${money(orderTotal(state, o))}</b></td></tr></table>
    ${(() => { const d = RG.damageSummary(o.checklist);
      return `<h2 style="margin:20px 0 8px">Checklist de avarias${d.count ? " (" + d.count + ")" : ""}</h2>` +
        (d.count
          ? d.groups.map(g => `<p style="margin:8px 0 2px"><b>${esc(g.name.toUpperCase())}</b></p>
              <ul style="margin:0 0 6px 20px">${g.items.map(i => `<li>☑ ${esc(i)}</li>`).join("")}</ul>`).join("") +
            (d.custom.length ? `<p style="margin:8px 0 2px"><b>OUTRAS AVARIAS</b></p>
              <ul style="margin:0 0 6px 20px">${d.custom.map(i => `<li>☑ ${esc(i)}</li>`).join("")}</ul>` : "")
          : `<p>Nenhuma avaria registrada na entrada.</p>`);
    })()}
    ${o.checklist && o.checklist.notes ? `<p style="margin-top:14px"><b>Observações:</b> ${esc(o.checklist.notes)}</p>` : ""}
    ${printPhotos.length ? `<h2 style="margin:20px 0 8px">Fotos do checklist</h2><div class="photos">${printPhotos.map(u => `<img src="${u}" alt="Foto do checklist">`).join("")}</div>` : ""}
    <p style="margin-top:28px">Assinatura: ___________________________________</p>`;
  window.print();
}

// ----- ações -----
async function setBookingStatus(b, status) {
  b.status = status;
  if (FB_ON && b.remoteId) {
    try { await fb.fsM.updateDoc(fb.fsM.doc(fb.db, "booking_requests", b.remoteId), { status }); }
    catch (e) { /* estado interno já atualizado */ }
  }
  await save();
}
document.addEventListener("click", async e => {
  const el = e.target.closest("[data-action]"); if (!el) return;
  const a = el.dataset.action, id = el.dataset.id;
  if (a === "modal-back" && e.target !== el) return;
  if (a === "modal-close" || a === "modal-back") return closeModal();
  if (bootRefreshing && view === "app" && !["tab", "mais", "logout", "install-app"].includes(a))
    return toast("Atualizando dados… só um instante.");
  if (a === "pub-vehicle-type") { pub.vehicleType = id; return renderPublic(); }
  if (a === "pub-desc-toggle") {
    pub.expandedDescriptions = pub.expandedDescriptions.includes(id)
      ? pub.expandedDescriptions.filter(x => x !== id)
      : [...pub.expandedDescriptions, id];
    return renderPublic();
  }
  if (a === "pub-service") { pub.serviceId = id; pub.time = null; return renderPublic(); }
  if (a === "pub-day") { pub.date = id; pub.time = null; return renderPublic(); }
  if (a === "pub-time") { pub.time = id; return renderPublic(); }
  if (a === "pub-submit") return submitBooking();
  if (a === "boot-retry") { window.location.reload(); return; }
  if (a === "go-login") { view = "login"; return renderLogin(); }
  if (a === "go-public") {
    if (!DEMO_MODE && !fb) return toast("Carregando o sistema… só um instante.");
    view = "public"; await loadPublic(); return renderPublic();
  }
  if (a === "toggle-pass") {
    const inp = $("#li-pass"); if (!inp) return;
    const show = inp.type === "password";
    inp.type = show ? "text" : "password";
    el.textContent = show ? "🙈" : "👁️";
    el.setAttribute("aria-label", show ? "Ocultar senha" : "Mostrar senha");
    el.title = show ? "Ocultar senha" : "Mostrar senha";
    inp.focus();
    return;
  }
  if (a === "install-app") return installApp();
  if (a === "do-login") return doLogin();
  if (a === "logout") return doLogout();
  if (a === "admin-renew") {
    if (!user || user.role !== "admin") return;
    const next = RG.renewLicenseDate(license);
    if (await saveLicense(next)) { renderAdmin(); toast("Validade renovada até " + fmtDate(next) + " ✅"); }
    return;
  }
  if (a === "admin-set-date") {
    if (!user || user.role !== "admin") return;
    const d = $("#admin-date").value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return toast("Escolha uma data.");
    if (await saveLicense(d)) { renderAdmin(); toast("Validade definida para " + fmtDate(d) + " ✅"); }
    return;
  }
  if (a === "admin-block") {
    if (!user || user.role !== "admin") return;
    modal(`<h2>Bloquear a área da loja agora?</h2>
      <p style="margin:12px 0">Raian e Ruan não vão conseguir entrar na área da loja até você renovar. O agendamento dos clientes pelo link continua funcionando.</p>
      <div class="row" style="margin-top:16px">
        <button class="btn ghost grow" data-action="modal-close">Voltar</button>
        <button class="btn danger grow" data-action="admin-block-confirm">Sim, bloquear</button></div>`);
    return;
  }
  if (a === "admin-block-confirm") {
    if (!user || user.role !== "admin") return;
    closeModal();
    if (await saveLicense(RG.blockedLicenseDate())) { renderAdmin(); toast("Área da loja bloqueada ⛔"); }
    return;
  }
  if (a === "admin-change-pass") {
    if (!user || user.role !== "admin") return;
    return adminChangePassword();
  }
  if (a === "tab") { closeModal(); tab = id; return renderApp(); }
  if (a === "mais") {
    modal(`<h2>Mais</h2><div class="mais-grid">${TABS.filter(([tid]) => tid !== "config" || isOwner())
      .map(([tid, ico, label]) => `<button class="${tab === tid ? "active" : ""}" data-action="tab" data-id="${tid}"><span>${ico}</span>${label}</button>`).join("")}</div>
      <p style="margin-top:14px"><button class="btn ghost block" data-action="modal-close">Fechar</button></p>`);
    return;
  }
  if (a === "dash-period") { dashPeriod = id; return renderApp(); }
  if (a === "dash-eye") { dashHide = !dashHide; return renderApp(); }
  if (a === "patio-filter") { patioFilter = id; tab = "patio"; return renderApp(); }
  if (a === "patio-clear") { patioFilter = null; return renderApp(); }
  if (a === "new-booking") return newOrderModal("agendamento");
  if (a === "new-quote") return newOrderModal("orcamento");
  if (a === "share-link") {
    const url = location.origin + location.pathname;
    if (navigator.share) navigator.share({ title: "Raian Garage — agendamento", url }).catch(() => {});
    else { await navigator.clipboard.writeText(url).catch(() => {}); toast("Link copiado: " + url); }
    return;
  }
  if (a === "confirm-booking") {
    const b = state.bookings.find(x => x.id === id); if (!b) return;
    const slot = daySlots(state, b.date, b.serviceId).slots.find(x => x.time === b.time);
    if (slot && !slot.free && slot.reason === "lotado" &&
        !confirm("Esse horário já lotou. Confirmar mesmo assim (encaixe)?")) return;
    await setBookingStatus(b, "confirmada");
    state.orders.unshift({ id: uid(), clientName: b.clientName, whatsapp: b.whatsapp, vehicle: b.vehicle, plate: b.plate,
      vehicleType: b.vehicleType || "", appliedPrices: appliedPricesFor([b.serviceId], b.vehicleType),
      items: [b.serviceId], date: b.date, time: b.time, status: "aguardando", discount: 0, employee: "Raian",
      checklist: { notes: "", photos: [] }, createdAt: new Date().toISOString() });
    await save(); renderApp(); toast("Agendamento confirmado e ordem criada ✅");
    return;
  }
  if (a === "reject-booking") {
    const b = state.bookings.find(x => x.id === id); if (!b) return;
    modal(`<h2>Recusar este agendamento?</h2>
      <div class="card" style="margin-top:14px"><b>${esc(b.clientName)}</b><br>
      <span class="muted">🚗 ${esc(b.vehicle)} ${b.plate ? "(" + esc(b.plate) + ")" : ""}${b.vehicleType ? " · " + esc(vehicleTypeLabel(b.vehicleType)) : ""}<br>
      ✨ ${esc((svcById(b.serviceId) || {}).name || "")} · 📅 ${fmtDate(b.date)} às ${b.time}</span></div>
      <div class="row" style="margin-top:16px">
        <button class="btn ghost grow" data-action="modal-close">Voltar</button>
        <button class="btn danger grow" data-action="reject-confirm" data-id="${b.id}">Sim, recusar</button></div>`);
    return;
  }
  if (a === "reject-confirm") {
    const b = state.bookings.find(x => x.id === id); if (!b) return;
    await setBookingStatus(b, "recusada"); closeModal(); renderApp(); toast("Solicitação recusada.");
    return;
  }
  if (a === "new-order") return newOrderModal();
  if (a === "create-order") {
    const items = [...document.querySelectorAll(".no-item:checked")].map(x => x.value);
    const name = $("#no-name").value.trim(), vehicle = $("#no-vehicle").value.trim();
    if (!name || !vehicle || !items.length) return toast("Preencha cliente, carro e ao menos um serviço.");
    const vehicleType = $("#no-vehicle-type").value;
    state.orders.unshift({ id: uid(), clientName: name, whatsapp: $("#no-whats").value.replace(/\D/g, ""),
      vehicle, plate: $("#no-plate").value.trim().toUpperCase(), vehicleType,
      appliedPrices: appliedPricesFor(items, vehicleType), items,
      date: $("#no-date").value, time: $("#no-time").value, status: "aguardando",
      discount: Number($("#no-discount").value.replace(",", ".")) || 0, employee: $("#no-emp").value,
      checklist: { notes: "", photos: [] }, createdAt: new Date().toISOString() });
    await save(); closeModal(); tab = "patio"; renderApp(); toast("Ordem criada ✅");
    return;
  }
  if (a === "advance-order") {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    const next = { aguardando: "lavando", lavando: "finalizando", finalizando: "pronto", pronto: "entregue" }[o.status];
    if (!next) return;
    o.status = next;
    if (next === "entregue") {
      o.closedAt = new Date().toISOString();
      state.finance.unshift({ id: uid(), kind: "receita", desc: `OS ${o.vehicle} (${o.clientName})`,
        value: orderTotal(state, o), date: todayIso(), orderId: o.id });
      toast("Entregue! Receita lançada no financeiro 💰");
    } else toast("Status: " + STATUS[next]);
    await save(); renderApp(); return;
  }
  if (a === "open-order") return openOrder(id);
  if (a === "print-order") return printOrder(id);
  if (a === "cancel-order") {
    if (!confirm("Cancelar esta ordem?")) return;
    const o = state.orders.find(x => x.id === id); o.status = "cancelada";
    await save(); closeModal(); renderApp(); toast("Ordem cancelada."); return;
  }
  if (a === "add-client") {
    const name = $("#nc-name").value.trim(); if (!name) return toast("Informe o nome.");
    state.clients.unshift({ id: uid(), name, whatsapp: $("#nc-whats").value.replace(/\D/g, ""),
      vehicles: $("#nc-vehicle").value.trim() ? [{ id: uid(), model: $("#nc-vehicle").value.trim(), plate: $("#nc-plate").value.trim().toUpperCase(), type: $("#nc-vehicle-type").value }] : [] });
    await save(); renderApp(); toast("Cliente cadastrado ✅"); return;
  }
  if (a === "del-client") {
    if (!confirm("Excluir este cliente?")) return;
    state.clients = state.clients.filter(c => c.id !== id); await save(); renderApp(); return;
  }
  if (a === "add-finance") {
    const value = Number($("#fin-value").value.replace(",", "."));
    if (!$("#fin-desc").value.trim() || !(value > 0)) return toast("Preencha descrição e valor.");
    state.finance.unshift({ id: uid(), kind: $("#fin-kind").value, desc: $("#fin-desc").value.trim(), value, date: $("#fin-date").value });
    await save(); renderApp(); toast("Lançamento salvo ✅"); return;
  }
  if (a === "del-finance") {
    if (!confirm("Excluir este lançamento?")) return;
    state.finance = state.finance.filter(f => f.id !== id); await save(); renderApp(); return;
  }
  if (a === "save-goals") {
    state.settings.goals = { daily: Number($("#goal-daily").value.replace(",", ".")) || 0,
      monthly: Number($("#goal-monthly").value.replace(",", ".")) || 0 };
    await save(); renderApp(); toast("Metas salvas 🎯"); return;
  }
  if (a === "followup-done") {
    state.followupsDone = [...(state.followupsDone || []), id]; await save(); renderApp(); return;
  }
  if (a === "save-service") {
    const sv = svcById(id);
    sv.name = $("#svc-name-" + id).value.trim() || sv.name;
    sv.description = cleanServiceDescription($("#svc-desc-" + id).value);
    sv.price = Number($("#svc-price-" + id).value.replace(",", ".")) || sv.price;
    sv.durationMin = Number($("#svc-dur-" + id).value) || sv.durationMin;
    const com = $("#svc-com-" + id).value.trim();
    sv.commission = com === "" ? null : Number(com.replace(",", "."));
    sv.pricesByType = readPricesByType("svc-pt-" + id);
    await save(); renderApp(); toast("Serviço atualizado ✅"); return;
  }
  if (a === "toggle-service") { const sv = svcById(id); sv.active = !sv.active; await save(); renderApp(); return; }
  if (a === "add-service") {
    const name = $("#ns-name").value.trim(); if (!name) return toast("Informe o nome do serviço.");
    state.services.push({ id: uid(), name, description: cleanServiceDescription($("#ns-desc").value), price: Number($("#ns-price").value.replace(",", ".")) || 0,
      durationMin: Number($("#ns-dur").value) || 60, active: true, commission: null,
      pricesByType: readPricesByType("ns-pt") });
    await save(); renderApp(); toast("Serviço adicionado ✅"); return;
  }
  if (a === "save-commission") {
    state.settings.generalCommission = Number($("#gen-com").value.replace(",", ".")) || 0;
    state.settings.priceNotice = $("#price-notice").checked;
    await save(); renderApp(); toast("Salvo ✅"); return;
  }
  if (a === "save-settings") {
    const s = state.settings;
    s.name = $("#cf-name").value.trim() || s.name;
    s.whatsapp = $("#cf-whats").value.replace(/\D/g, "");
    s.address = $("#cf-address").value.trim(); s.cnpj = $("#cf-cnpj").value.trim(); s.email = $("#cf-email").value.trim();
    s.openDays = [0, 1, 2, 3, 4, 5, 6].filter(i => $("#cf-day-" + i).checked);
    s.open = $("#cf-open").value; s.close = $("#cf-close").value;
    s.lunchStart = $("#cf-lunch1").value; s.lunchEnd = $("#cf-lunch2").value;
    s.capacity = Math.max(1, Number($("#cf-cap").value) || 2);
    s.slotMinutes = Math.max(10, Number($("#cf-slot").value) || 30);
    s.minAdvanceMin = Math.max(0, Number($("#cf-adv").value) || 0);
    s.windowDays = Math.max(1, Number($("#cf-window").value) || 30);
    await save(); renderApp(); toast("Configurações salvas ✅"); return;
  }
  if (a === "add-block") {
    if (!$("#blk-date").value) return toast("Escolha a data.");
    state.settings.blocked = [...(state.settings.blocked || []), { date: $("#blk-date").value, reason: $("#blk-reason").value.trim() }];
    await save(); renderApp(); toast("Dia bloqueado."); return;
  }
  if (a === "del-block") {
    state.settings.blocked.splice(Number(id), 1); await save(); renderApp(); return;
  }
  if (a === "clear-examples") {
    if (!confirm("Remover todos os dados de exemplo? Serviços e horários ficam.")) return;
    state.clients = state.clients.filter(x => !x.example);
    state.bookings = state.bookings.filter(x => !x.example);
    state.orders = state.orders.filter(x => !x.example);
    state.finance = state.finance.filter(x => !x.example);
    await save(); renderApp(); toast("Dados de exemplo removidos 🧹"); return;
  }
});
document.addEventListener("input", e => {
  if (e.target.dataset && e.target.dataset.descCount) {
    const counter = document.getElementById(e.target.dataset.descCount);
    if (counter) counter.textContent = e.target.value.length + "/" + SERVICE_DESCRIPTION_MAX;
  }
  if (e.target.dataset && e.target.dataset.input === "cli-search")
    $("#cli-list").innerHTML = clientList(e.target.value);
  if (e.target.id === "no-discount") updateNewOrderPrices();
});
document.addEventListener("change", e => {
  if (e.target.id === "no-vehicle-type" || e.target.classList.contains("no-item")) updateNewOrderPrices();
});
document.addEventListener("keydown", e => { if (e.key === "Escape") closeModal(); });

// ----- início -----
// Pinta já do cache local (interno se a última tela foi a loja, senão a
// vitrine) e atualiza em 2º plano: SDK/auth/Firestore não seguram a pintura.
function bootPaintFromCache() {
  // Interno só pinta depois do auth confirmar o dono do cache (nunca dado de
  // outra conta); aqui, só a vitrine pública (anonimizada) pinta na hora.
  const last = cacheRead(CACHE_LAST_VIEW_KEY);
  if (last !== "app" && last !== "admin") {
    const c = cacheRead(CACHE_PUBLIC_KEY);
    if (c && c.state && c.state.settings && Array.isArray(c.state.services)) {
      state = { settings: Object.assign(RG.defaultSettings(), c.state.settings), services: c.state.services,
                bookings: c.state.bookings || [], orders: c.state.orders || [] };
      view = "public"; bootRefreshing = true; renderPublic(); return true;
    }
  }
  return false;
}
(async function init() {
  const painted = bootPaintFromCache();
  if (!DEMO_MODE) {
    try { await loadFirebaseWithRetry(); }
    catch (e) { return renderBootError(); } // sem rede/CDN: erro, nunca demo
  }
  try {
    if (!DEMO_MODE) {
      const fbUser = await new Promise(resolve => {
        const off = fb.authM.onAuthStateChanged(fb.auth, u => { off(); resolve(u); });
      });
      if (fbUser) {
        const c = cacheRead(CACHE_INTERNAL_KEY);
        if (c && c.ownerKey === fbUser.uid && c.state && c.state.settings && c.user && c.user.role !== "admin") {
          state = c.state; user = c.user; license = c.license || null;
          view = "app"; bootRefreshing = true; renderApp();
        }
        const [prof] = await Promise.all([loadProfile(fbUser), loadLicense()]);
        if (prof && prof.role === "admin") {
          cacheClearInternal();
          user = { name: prof.name, role: prof.role, email: fbUser.email };
          cacheWrite(CACHE_LAST_VIEW_KEY, "admin"); if (view !== "login") { view = "admin"; renderAdmin(); } return;
        }
        if (prof) {
          user = { name: prof.name, role: prof.role, email: fbUser.email };
          await loadInternal(); cacheSaveInternal(); if (view !== "login") { view = "app"; renderApp(); } return;
        }
      }
      // sem sessão/perfil: cache interno não pode ficar na tela
      cacheClearInternal(); user = null; license = null;
    } else {
      const u = sessionStorage.getItem("rg-demo-user");
      if (u && DEMO_USERS[u]) {
        user = { name: DEMO_USERS[u].name, role: DEMO_USERS[u].role };
        const c = cacheRead(CACHE_INTERNAL_KEY);
        if (user.role !== "admin" && c && c.ownerKey === "demo:" + user.name.toLowerCase() && c.state && c.state.settings) {
          state = c.state; license = c.license || null; view = "app"; bootRefreshing = true; renderApp();
        }
        if (user.role === "admin") { cacheClearInternal(); await loadLicense(); view = "admin"; cacheWrite(CACHE_LAST_VIEW_KEY, "admin"); return renderAdmin(); }
        await Promise.all([loadLicense(), loadInternal()]);
        view = "app"; cacheSaveInternal(); return renderApp();
      }
      cacheClearInternal(); user = null; license = null;
    }
    cacheWrite(CACHE_LAST_VIEW_KEY, "public");
    await loadPublic(); if (view !== "login") { view = "public"; renderPublic(); }
  } catch (e) {
    // Falha inesperada sem nada pintado: erro amigável em vez de tela vazia.
    // Com cache pintado (vitrine/loja), mantém o que está na tela.
    if (!painted && !state) renderBootError();
  } finally { bootRefreshing = false; hideBoot(); }
})();
}
