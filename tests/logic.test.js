// Testes da lógica pura: node tests/logic.test.js
const RG = require("../app.js");
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? "✓ " : "✗ FALHOU ") + name); };

// sábado 2026-01-03, "agora" = sexta 2026-01-02 10:00
const now = new Date(2026, 0, 2, 10, 0);
const st = RG.seedState(now);
st.bookings = []; st.orders = [];
const SAT = "2026-01-03", MON = "2026-01-05";

// segunda fechada
ok("segunda-feira fechada", RG.daySlots(st, MON, "lav-basica", now).closed === true);
// sábado aberto, primeiro horário 07:00 livre com 2 vagas
let day = RG.daySlots(st, SAT, "lav-basica", now);
ok("sábado aberto", day.closed === false);
ok("07:00 livre, 2 vagas", day.slots[0].time === "07:00" && day.slots[0].free && day.slots[0].remaining === 2);
// almoço: lavagem premium (2h) às 11:00 termina 13:00, dentro do almoço => não livre
day = RG.daySlots(st, SAT, "lav-premium", now);
const s11 = day.slots.find(s => s.time === "11:00");
ok("premium 11:00 bloqueada pelo almoço", !s11.free && s11.reason === "almoço");
// limpeza interna (3h) às 16:00 termina 19:00 > fechamento => não cabe
day = RG.daySlots(st, SAT, "interna", now);
const s16 = day.slots.find(s => s.time === "16:00");
ok("interna 16:00 não cabe", !s16.free && s16.reason === "não cabe");
// lotado: 2 carros confirmados às 08:00 (capacidade 2)
st.bookings = [1, 2].map(i => ({ id: "b" + i, serviceId: "lav-basica", date: SAT, time: "08:00", status: "confirmada" }));
day = RG.daySlots(st, SAT, "lav-basica", now);
const s08 = day.slots.find(s => s.time === "08:00");
ok("08:00 lotado com 2 carros", !s08.free && s08.reason === "lotado" && s08.remaining === 0);
const s0730 = day.slots.find(s => s.time === "07:30");
ok("07:30 (1h) sobrepõe os 2 das 08:00 => lotado", !s0730.free && s0730.reason === "lotado");
ok("07:00 termina 08:00 sem sobrepor => 2 vagas", day.slots[0].free && day.slots[0].remaining === 2);
// pendente não segura vaga
st.bookings.push({ id: "b3", serviceId: "lav-basica", date: SAT, time: "10:00", status: "pendente" });
day = RG.daySlots(st, SAT, "lav-basica", now);
ok("pendente não segura vaga (10:00 livre)", day.slots.find(s => s.time === "10:00").free);
// passado / antecedência: sábado 07:30 com agora sábado 07:00 => antecedência mínima 60min
const satMorning = new Date(2026, 0, 3, 7, 0);
day = RG.daySlots(st, SAT, "lav-basica", satMorning);
ok("07:30 recusado por antecedência", day.slots.find(s => s.time === "07:30").reason === "antecedência mínima");
ok("08:00 aceito (60min exatos, mas lotado aqui)", day.slots.find(s => s.time === "08:00").reason === "lotado");
// dia bloqueado
st.settings.blocked = [{ date: SAT, reason: "feriado" }];
ok("dia bloqueado fecha a agenda", RG.daySlots(st, SAT, "lav-basica", now).closed === true);
st.settings.blocked = [];

// comissão por serviço com geral de reserva
const st2 = RG.seedState(now);
st2.services.find(s => s.id === "lav-basica").commission = 20; // 20% só na básica
const order = { items: ["lav-basica", "cera"], discount: 0 }; // 50*20% + 120*10% = 10 + 12 = 22
ok("comissão por serviço + geral = R$22", Math.abs(RG.orderCommission(st2, order) - 22) < 0.001);
ok("total da ordem = R$170", RG.orderTotal(st2, order) === 170);
const orderDesc = { items: ["lav-basica"], discount: 10 }; // (50-10)*20% = 8
ok("comissão com desconto = R$8", Math.abs(RG.orderCommission(st2, orderDesc) - 8) < 0.001);

// seed confere com a loja real
ok("5 serviços reais", st2.services.map(s => s.name).join("|") ===
  "Lavagem básica|Lavagem premium|Cera na pintura|Proteção dos plásticos|Limpeza interna completa");
ok("horário sáb/dom 07–18 almoço 12–13:30",
  JSON.stringify(st2.settings.openDays) === "[0,6]" && st2.settings.open === "07:00" &&
  st2.settings.close === "18:00" && st2.settings.lunchStart === "12:00" && st2.settings.lunchEnd === "13:30");
ok("WhatsApp formatado", RG.fmtWhats(st2.settings.whatsapp) === "(84) 99477-4427");

// validação da solicitação pública + vitrine anonimizada
const st3 = RG.seedState(now); st3.bookings = []; st3.orders = [];
const reqOk = { clientName: "Cliente Teste", whatsapp: "84911112222", vehicle: "Fiat Uno", plate: "TST1A23",
                serviceId: "lav-basica", date: SAT, time: "08:00" };
ok("booking público válido aceito", RG.validateBookingRequest(st3, reqOk, now).ok === true);
ok("booking segunda (fechado) recusado", RG.validateBookingRequest(st3, { ...reqOk, date: MON }, now).ok === false);
ok("booking almoço recusado", RG.validateBookingRequest(st3,
  { ...reqOk, serviceId: "lav-premium", time: "11:00" }, now).ok === false);
ok("booking WhatsApp curto recusado", RG.validateBookingRequest(st3, { ...reqOk, whatsapp: "123" }, now).ok === false);
st3.bookings = [1, 2].map(i => ({ id: "c" + i, clientName: "Segredo " + i, whatsapp: "8490000000" + i,
  vehicle: "Carro", plate: "SEC" + i, serviceId: "lav-basica", date: SAT, time: "08:00", status: "confirmada" }));
ok("booking lotado recusado", RG.validateBookingRequest(st3, reqOk, now).ok === false);
const pubDoc = RG.publicShopData(st3);
const pubJson = JSON.stringify(pubDoc);
ok("vitrine sem nome/telefone/placa de cliente",
  !pubJson.includes("Segredo") && !pubJson.includes("8490000000") && !pubJson.includes("SEC1"));
ok("vitrine com ocupação anonimizada e contato da loja",
  pubDoc.bookings.length === 2 && pubDoc.settings.whatsapp === st3.settings.whatsapp &&
  pubDoc.services.length === 5 && !("goals" in pubDoc.settings));

// validade/renovação (shop/license)
const licNow = new Date(2026, 11, 29, 12, 0); // 29/12/2026 local
ok("licença longe = ativo sem aviso",
  RG.licenseStatus({ expiresAt: "2027-01-28", plan: "mensal" }, licNow).status === "ativo" &&
  RG.licenseStatus({ expiresAt: "2027-01-28" }, licNow).daysLeft === 30);
ok("licença faltando 7 dias = aviso",
  RG.licenseStatus({ expiresAt: "2027-01-05" }, licNow).status === "aviso" &&
  RG.licenseStatus({ expiresAt: "2027-01-05" }, licNow).daysLeft === 7);
ok("licença vence hoje = aviso (ainda vale o dia)",
  RG.licenseStatus({ expiresAt: "2026-12-29" }, licNow).status === "aviso" &&
  RG.licenseStatus({ expiresAt: "2026-12-29" }, licNow).daysLeft === 0);
ok("licença vencida ontem = carência com 4 dias restantes",
  RG.licenseStatus({ expiresAt: "2026-12-28" }, licNow).status === "carencia" &&
  RG.licenseStatus({ expiresAt: "2026-12-28" }, licNow).graceLeft === 4);
ok("licença vencida há 5 dias = último dia de carência",
  RG.licenseStatus({ expiresAt: "2026-12-24" }, licNow).status === "carencia" &&
  RG.licenseStatus({ expiresAt: "2026-12-24" }, licNow).graceLeft === 0);
ok("licença vencida há 6 dias = bloqueado",
  RG.licenseStatus({ expiresAt: "2026-12-23" }, licNow).status === "vencido");
ok("sem documento de licença = ativo sem aviso",
  RG.licenseStatus(null, licNow).status === "ativo" &&
  RG.licenseStatus(undefined, licNow).daysLeft === null &&
  RG.licenseStatus({}, licNow).status === "ativo" &&
  RG.licenseStatus({ expiresAt: "data-errada" }, licNow).status === "ativo");

// painel: faturamento por período + contadores do pátio
const st4 = RG.seedState(licNow); // 29/12/2026
st4.finance = [
  { kind: "receita", value: 100, date: "2026-12-29" },
  { kind: "receita", value: 50, date: "2026-12-28" },
  { kind: "receita", value: 30, date: "2026-12-23" },
  { kind: "receita", value: 999, date: "2026-12-22" },
  { kind: "despesa", value: 40, date: "2026-12-29" }
];
st4.orders = [
  { status: "aguardando", date: "2026-12-29", time: "09:00" },
  { status: "lavando", date: "2026-12-29", time: "08:00" },
  { status: "finalizando", date: "2026-12-28", time: "08:00" },
  { status: "pronto", date: "2026-12-29", time: "07:30" },
  { status: "entregue", date: "2026-12-29", time: "07:00" },
  { status: "cancelada", date: "2026-12-29", time: "10:00" }
];
ok("painel faturamento hoje = 100 (despesa fora)", RG.dashboardStats(st4, "hoje", licNow).revenue === 100);
ok("painel faturamento ontem = 50", RG.dashboardStats(st4, "ontem", licNow).revenue === 50);
ok("painel faturamento 7 dias = 180", RG.dashboardStats(st4, "7dias", licNow).revenue === 180);
const cnt = RG.dashboardStats(st4, "hoje", licNow).counts;
ok("painel contadores 1/2/1/1", cnt.parafazer === 1 && cnt.servico === 2 && cnt.concluido === 1 && cnt.pago === 1);
ok("painel agendamentos de hoje sem cancelada, ordenados",
  RG.dashboardStats(st4, "hoje", licNow).todayOrders.map(o => o.time).join() === "07:00,07:30,08:00,09:00");

// descrição dos serviços: padrão, fallback p/ estado antigo e vazia respeitada
ok("seed com descrições padrão", st2.services.every(x => x.description && x.description.length > 10));
const semDesc = { id: "cera", name: "Cera na pintura" };
ok("serviço antigo sem description usa padrão",
  RG.serviceDescription(semDesc) === "Cera protetora que devolve o brilho e protege a pintura.");
ok("descrição salva vazia é respeitada", RG.serviceDescription({ id: "cera", description: "" }) === "");
ok("descrição editada prevalece", RG.serviceDescription({ id: "cera", description: "Nova." }) === "Nova.");
const st5 = RG.seedState(now);
delete st5.services[0].description; // simula estado já salvo no Firestore
st5.services[1].description = "Descrição editada pelo dono.";
const pub5 = RG.publicShopData(st5);
ok("shop/public inclui description com fallback",
  pub5.services[0].description === "Lavagem externa completa com secagem e pretinho nos pneus." &&
  pub5.services[1].description === "Descrição editada pelo dono.");
// descrição longa: limite de 2000, salva/publica completa e vitrine resume
const desc2000 = "a".repeat(2000);
ok("limite da descrição é 2000 caracteres", RG.SERVICE_DESCRIPTION_MAX === 2000);
ok("descrição de 2000 salva sem truncar",
  RG.cleanServiceDescription("  " + desc2000 + "  ") === desc2000 &&
  RG.cleanServiceDescription(desc2000 + "extra").length === 2000);
const stLong = RG.seedState(now);
stLong.services[0].description = desc2000;
ok("shop/public inclui descrição completa de 2000",
  RG.publicShopData(stLong).services[0].description === desc2000);
const previewLong = RG.serviceDescriptionPreview(stLong.services[0]);
ok("vitrine resume descrição longa com reticências",
  previewLong.truncated && previewLong.text.length <= 181 && previewLong.text.endsWith("…"));
ok("descrição curta não é resumida",
  RG.serviceDescriptionPreview({ description: "Curta." }).text === "Curta." &&
  !RG.serviceDescriptionPreview({ description: "Curta." }).truncated);

// controle do admin: renovar +30 e bloquear
ok("renovar válido soma 30 do vencimento (não perde dias)",
  RG.renewLicenseDate({ expiresAt: "2027-01-28" }, licNow) === "2027-02-27");
ok("renovar vencido soma 30 de hoje",
  RG.renewLicenseDate({ expiresAt: "2026-12-20" }, licNow) === "2027-01-28");
ok("renovar sem licença soma 30 de hoje",
  RG.renewLicenseDate(null, licNow) === "2027-01-28");
ok("bloquear põe vencimento 10 dias atrás (passa da carência)",
  RG.blockedLicenseDate(licNow) === "2026-12-19" &&
  RG.licenseStatus({ expiresAt: RG.blockedLicenseDate(licNow) }, licNow).status === "vencido");
ok("renovar depois de bloquear desbloqueia",
  RG.licenseStatus({ expiresAt: RG.renewLicenseDate({ expiresAt: RG.blockedLicenseDate(licNow) }, licNow) }, licNow).status === "ativo");

// checklist de avarias por categorias
ok("categorias de avaria na ordem da referência",
  RG.DAMAGE_CATEGORIES.map(c => c.name).join("|") === "Exterior|Interior|Rodas|Vidros" &&
  RG.DAMAGE_CATEGORIES[0].items.join("|") === "Amassados|Arranhões na lataria|Risco no para-choque|Mancha na pintura" &&
  RG.DAMAGE_CATEGORIES[3].items.join("|") === "Vidros trincados|Vidro quebrado");
ok("ordem antiga sem damages abre vazia",
  RG.damageSummary({ items: {}, notes: "", photos: [] }).count === 0 &&
  RG.damageSummary(undefined).count === 0 && RG.damageSummary(null).groups.length === 0);
const ckDmg = { items: {}, notes: "", photos: [] };
ok("marcar avarias conta e agrupa por categoria",
  RG.setDamage(ckDmg, "Amassados", true) === 1 &&
  RG.setDamage(ckDmg, "Vidro quebrado", true) === 2 &&
  RG.damageSummary(ckDmg).groups.map(g => g.name).join("|") === "Exterior|Vidros");
ok("desmarcar remove do resumo",
  RG.setDamage(ckDmg, "Amassados", false) === 1 &&
  RG.damageSummary(ckDmg).groups[0].name === "Vidros");
ok("avaria personalizada entra marcada e sem duplicar",
  RG.addCustomDamage(ckDmg, "  Farol trincado ") === true &&
  RG.addCustomDamage(ckDmg, "farol trincado") === false &&
  RG.damageSummary(ckDmg).custom.join() === "Farol trincado" &&
  RG.damageSummary(ckDmg).count === 2);
ok("personalizada igual a item padrão marca o padrão",
  RG.addCustomDamage(ckDmg, "pneus desgastados") === true &&
  ckDmg.damages["Pneus desgastados"] === true &&
  RG.damageSummary(ckDmg).custom.length === 1);
ok("remover personalizada",
  RG.removeCustomDamage(ckDmg, "Farol trincado") === true &&
  RG.removeCustomDamage(ckDmg, "Farol trincado") === false &&
  RG.damageSummary(ckDmg).count === 2);
ok("personalizada vazia não entra", RG.addCustomDamage(ckDmg, "   ") === false);


// preços por tipo de veículo (editáveis pelo dono; vazio = padrão)
ok("6 tipos de veículo na ordem combinada",
  RG.VEHICLE_TYPES.map(t => t.id).join("|") === "hatch|sedan|suv|picape|caminhao|moto" &&
  RG.vehicleTypeLabel("suv") === "SUV" && RG.vehicleTypeLabel("x") === "");
const svcTipo = { id: "lav-basica", price: 50, pricesByType: { suv: 70, picape: "90,50", moto: "", hatch: null } };
ok("priceFor usa preço do tipo quando definido", RG.priceFor(svcTipo, "suv") === 70);
ok("priceFor aceita vírgula decimal", RG.priceFor(svcTipo, "picape") === 90.5);
ok("priceFor cai no padrão sem preço do tipo",
  RG.priceFor(svcTipo, "sedan") === 50 && RG.priceFor(svcTipo, "moto") === 50 &&
  RG.priceFor(svcTipo, "hatch") === 50 && RG.priceFor(svcTipo, "") === 50 &&
  RG.priceFor({ price: 50 }, "suv") === 50 && RG.priceFor(null, "suv") === 0);
ok("cleanPricesByType descarta vazio/inválido/desconhecido",
  JSON.stringify(RG.cleanPricesByType({ suv: 70, moto: "", caminhao: "abc", aviao: 10, sedan: -5 })) === '{"suv":70}' &&
  JSON.stringify(RG.cleanPricesByType(undefined)) === "{}");
const st6 = RG.seedState(now); st6.bookings = []; st6.orders = [];
st6.services.find(x => x.id === "lav-basica").pricesByType = { suv: 70 };
const pub6 = RG.publicShopData(st6);
ok("shop/public inclui pricesByType limpo",
  pub6.services[0].pricesByType.suv === 70 &&
  JSON.stringify(pub6.services[1].pricesByType) === "{}");
ok("booking com vehicleType válido aceito",
  RG.validateBookingRequest(st6, { ...reqOk, vehicleType: "suv" }, now).ok === true);
ok("booking sem vehicleType continua aceito (antigo)",
  RG.validateBookingRequest(st6, reqOk, now).ok === true);
ok("booking com vehicleType inválido recusado",
  RG.validateBookingRequest(st6, { ...reqOk, vehicleType: "aviao" }, now).ok === false);
const ordemSuv = { items: ["lav-basica", "cera"], discount: 0, vehicleType: "suv" };
ok("total da ordem usa preço do tipo (70+120)", RG.orderTotal(st6, ordemSuv) === 190);
ok("comissão sobre preço aplicado do tipo (10% de 190)",
  Math.abs(RG.orderCommission(st6, ordemSuv) - 19) < 0.001);
const ordemAplicada = { items: ["lav-basica"], discount: 0, vehicleType: "suv", appliedPrices: { "lav-basica": 65 } };
ok("preço aplicado gravado manda sobre tabela atual",
  RG.orderItemPrice(st6, ordemAplicada, "lav-basica") === 65 && RG.orderTotal(st6, ordemAplicada) === 65);
ok("ordem antiga sem tipo/aplicado usa padrão",
  RG.orderTotal(st6, { items: ["lav-basica"], discount: 0 }) === 50);

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
