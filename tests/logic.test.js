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

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
