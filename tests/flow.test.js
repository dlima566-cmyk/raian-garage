const { JSDOM, requestInterceptor } = require("jsdom");
// Demo SÓ com ?demo=1 explícito; config.js vazio aqui prova que nem
// config ausente derruba o sistema real pra demonstração (ver fim do teste).
const demoConfig = requestInterceptor(async (request) => {
  if (request.url.includes("/config.js")) {
    return new Response('window.RAIAN_CONFIG = { firebaseConfig: { apiKey: "", authDomain: "", projectId: "", storageBucket: "", messagingSenderId: "", appId: "" } };', {
      headers: { "Content-Type": "text/javascript" }
    });
  }
});
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? "✓ " : "✗ FALHOU ") + n); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const dom = await JSDOM.fromURL("http://127.0.0.1:8791/?demo=1", {
    resources: { interceptors: [demoConfig] }, runScripts: "dangerously", pretendToBeVisual: true
  });
  const w = dom.window, d = w.document;
  w.confirm = () => true; w.print = () => { w.__printed = true; };
  await sleep(1200);
  const txt = () => d.body.textContent;
  const click = async (sel) => { const el = d.querySelector(sel); if (!el) throw new Error("não achou " + sel); el.click(); await sleep(250); };

  ok("splash de abertura some após a primeira pintura", !d.querySelector("#boot-splash"));
  ok("vitrine abre com logo/serviços/horário", txt().includes("Lavagem básica") && txt().includes("Sábado e domingo"));
  ok("vitrine mostra descrição dos serviços",
    txt().includes("Lavagem externa completa com secagem e pretinho nos pneus.") &&
    txt().includes("Higienização completa de bancos, carpetes, teto e painel."));
  ok("banner de demonstração visível", txt().includes("MODO DEMONSTRAÇÃO"));
  ok("aviso tabela em atualização", txt().includes("Tabela de preços em atualização"));
  ok("sem CNPJ na vitrine", !txt().includes("CNPJ"));
  ok("botão Instalar app na vitrine", !!d.querySelector('[data-action="install-app"]'));
  ok("vitrine com pílulas de tipo de veículo (6, hatch selecionado)",
    d.querySelectorAll('[data-action="pub-vehicle-type"]').length === 6 &&
    d.querySelector('[data-action="pub-vehicle-type"][data-id="hatch"]').classList.contains("selected") &&
    txt().includes("Tipo do seu veículo") && txt().includes("SUV") && txt().includes("Caminhão"));
  await click('[data-action="install-app"]');
  ok("instalar sem prompt mostra instruções", txt().includes("Adicionar à tela inicial") && txt().includes("Adicionar à Tela de Início"));
  await click('[data-action="modal-close"]');

  // solicitar agendamento: primeiro horário livre
  const freeSlot = d.querySelector(".slot:not([disabled])");
  ok("há horário livre na vitrine", !!freeSlot);
  freeSlot.click(); await sleep(200);
  d.querySelector("#bk-name").value = "Teste Fluxo";
  d.querySelector("#bk-whats").value = "84911112222";
  d.querySelector("#bk-vehicle").value = "Fiat Uno";
  d.querySelector("#bk-plate").value = "TST1A23";
  await click('[data-action="pub-vehicle-type"][data-id="suv"]');
  // re-render apaga os campos: preenche de novo já com o tipo escolhido
  d.querySelector("#bk-name").value = "Teste Fluxo";
  d.querySelector("#bk-whats").value = "84911112222";
  d.querySelector("#bk-vehicle").value = "Fiat Uno";
  d.querySelector("#bk-plate").value = "TST1A23";
  const freeSlot2 = d.querySelector(".slot:not([disabled])");
  freeSlot2.click(); await sleep(200);
  d.querySelector("#bk-name").value = "Teste Fluxo";
  d.querySelector("#bk-whats").value = "84911112222";
  d.querySelector("#bk-vehicle").value = "Fiat Uno";
  d.querySelector("#bk-plate").value = "TST1A23";
  await click('[data-action="pub-submit"]');
  ok("solicitação enviada (modal)", txt().includes("Solicitação enviada"));
  await click('[data-action="modal-close"]');

  // login errado
  await click('[data-action="go-login"]');
  d.querySelector("#li-user").value = "ruan"; d.querySelector("#li-pass").value = "errada";
  await click('[data-action="do-login"]');
  ok("login errado recusado", txt().includes("incorretos"));
  // login certo Ruan
  d.querySelector("#li-pass").value = "demo123";
  await click('[data-action="do-login"]');
  ok("Ruan entrou como sócio", txt().includes("Ruan") && txt().includes("Funcionário/Sócio"));
  ok("painel novo: faturamento, ações e contadores",
    txt().includes("Faturamento de hoje") && txt().includes("+ Nova OS") &&
    txt().includes("CARROS NO PÁTIO") && txt().includes("AGENDAMENTOS DE HOJE"));
  ok("barra inferior: 6 colunas na ordem, + no fluxo e Mais",
    [...d.querySelectorAll(".bottomnav > button")].length === 6 &&
    [...d.querySelectorAll(".bottomnav > button")].map(b => b.getAttribute("aria-label") || b.textContent.trim()).join("|") ===
      "Início|Pátio|Nova ordem|OS|Agenda|Mais" &&
    !d.querySelector(".bottomnav .nav-plus-space"));
  await click('[data-action="dash-period"][data-id="7dias"]');
  ok("seletor de período troca o faturamento", txt().includes("Faturamento dos últimos 7 dias"));
  await click('[data-action="dash-eye"]');
  ok("olho oculta o faturamento", txt().includes("R$ ••••••"));
  await click('[data-action="patio-filter"][data-id="servico"]');
  ok("contador abre pátio filtrado", txt().includes("Em serviço") && txt().includes("Ver pátio todo"));
  await click('[data-action="tab"][data-id="inicio"]');
  ok("solicitação do cliente chegou pendente", txt().includes("Teste Fluxo"));
  ok("solicitação guarda tipo do veículo (SUV)", txt().includes("SUV"));

  // recusar -> Voltar mantém
  const rejBtn = [...d.querySelectorAll('[data-action="reject-booking"]')]
    .find(b => b.closest('.card').textContent.includes('Teste Fluxo'));
  rejBtn.click(); await sleep(250);
  ok("confirmação de recusa abre com dados", txt().includes("Recusar este agendamento?"));
  await click('[data-action="modal-close"]'); // Voltar
  ok("Voltar mantém pendente", txt().includes("Teste Fluxo"));
  // recusar -> Sim recusa
  const rej2 = [...d.querySelectorAll('[data-action="reject-booking"]')]
    .find(b => b.closest('.card').textContent.includes('Teste Fluxo'));
  rej2.click(); await sleep(250);
  await click('[data-action="reject-confirm"]');
  ok("Sim, recusar remove dos pendentes", !d.querySelector("main").textContent.includes("Teste Fluxo"));

  // Ruan vê financeiro (pelo Mais), sem Config
  await click('[data-action="mais"]');
  ok("Ruan sem aba Config", !d.querySelector('[data-action="tab"][data-id="config"]'));
  await click('[data-action="tab"][data-id="financeiro"]');
  ok("Ruan vê financeiro/comissões", txt().includes("Financeiro") && txt().includes("Comissões do mês"));

  // checklist câmera-only + PDF
  await click('[data-action="tab"][data-id="patio"]');
  await click('[data-action="open-order"]');
  const file = d.querySelector("#ck-photo");
  ok("checklist só câmera (capture=environment)", !!file && file.getAttribute("capture") === "environment");
  ok("sem opção de galeria", !txt().toLowerCase().includes("galeria"));
  ok("sem checklist de entrada antigo na ordem",
    !txt().includes("Checklist de entrada") && !txt().includes("Lataria e pintura") &&
    !txt().includes("Pertences no veículo") && !txt().includes("Faróis e lanternas") &&
    !d.querySelector("[data-check]"));
  // checklist de avarias por categorias
  ok("avarias separadas por lugar do carro",
    txt().includes("Checklist de avarias") &&
    [...d.querySelectorAll(".damage-cat")].map(e => e.textContent).join("|") === "Exterior|Interior|Rodas|Vidros" &&
    txt().includes("Arranhões na lataria") && txt().includes("Falta de peça/acessório") &&
    txt().includes("Pneus desgastados") && txt().includes("Vidro quebrado") &&
    d.querySelector("#ck-damage-count").textContent.includes("Nenhuma avaria"));
  const dmgBox = name => d.querySelector(`.dmg-check[data-damage="${name}"]`);
  dmgBox("Amassados").click(); await sleep(250);
  dmgBox("Vidro quebrado").click(); await sleep(250);
  ok("marcar avarias atualiza contador",
    dmgBox("Amassados").checked && dmgBox("Vidro quebrado").checked &&
    d.querySelector("#ck-damage-count").textContent.includes("2 avarias"));
  d.querySelector("#ck-damage-custom").value = "Farol trincado";
  await click("#ck-damage-add");
  ok("avaria personalizada entra marcada",
    txt().includes("Outras avarias") && txt().includes("Farol trincado") &&
    d.querySelector("#ck-damage-count").textContent.includes("3 avarias"));
  // sair e voltar: marcações persistem
  await click('[data-action="modal-close"]');
  await click('[data-action="open-order"]');
  ok("avarias persistem ao sair e voltar",
    d.querySelector('.dmg-check[data-damage="Amassados"]').checked &&
    d.querySelector('.dmg-check[data-damage="Vidro quebrado"]').checked &&
    txt().includes("Farol trincado") &&
    d.querySelector("#ck-damage-count").textContent.includes("3 avarias"));
  await click('[data-remove-damage="Farol trincado"]');
  ok("remover personalizada atualiza contador",
    !txt().includes("Farol trincado") &&
    d.querySelector("#ck-damage-count").textContent.includes("2 avarias"));
  await click('[data-action="print-order"]');
  const pa = d.querySelector(".print-area");
  ok("PDF/impressão com logo e loja", !!pa && pa.innerHTML.includes("assets/logo.svg") && pa.textContent.includes("Raian Garage") && w.__printed);
  ok("PDF sem checklist de entrada antigo",
    !pa.textContent.includes("Checklist de entrada") &&
    !pa.textContent.includes("Lataria e pintura") &&
    !pa.textContent.includes("Pertences no veículo"));
  ok("PDF com avarias agrupadas por categoria",
    pa.textContent.includes("Checklist de avarias (2)") &&
    pa.textContent.includes("EXTERIOR") && pa.textContent.includes("Amassados") &&
    pa.textContent.includes("VIDROS") && pa.textContent.includes("Vidro quebrado"));

  // logout + Raian vê Config
  await click('[data-action="modal-close"]');
  await click('[data-action="logout"]');
  await click('[data-action="go-login"]');
  d.querySelector("#li-user").value = "raian"; d.querySelector("#li-pass").value = "demo123";
  await click('[data-action="do-login"]');
  await click('[data-action="mais"]');
  ok("Raian dono com aba Config", !!d.querySelector('[data-action="tab"][data-id="config"]'));
  await click('[data-action="tab"][data-id="config"]');
  ok("config com horários/vagas e limpar exemplos", txt().includes("Horários e vagas") && txt().includes("Limpar dados de exemplo"));

  // editar descrição do serviço reflete na vitrine
  await click('[data-action="mais"]');
  await click('[data-action="tab"][data-id="servicos"]');
  ok("tela de serviços com textarea de descrição",
    !!d.querySelector("#svc-desc-lav-basica") &&
    d.querySelector("#svc-desc-lav-basica").value.includes("pretinho nos pneus"));
  const longDesc = ("Descrição editada no teste. " + "detalhe ".repeat(300))
    .slice(0, 2000 - " FIM-DESCRICAO".length) + " FIM-DESCRICAO";
  const descBox = d.querySelector("#svc-desc-lav-basica");
  descBox.value = longDesc;
  descBox.dispatchEvent(new w.Event("input", { bubbles: true }));
  ok("descrição aceita 2000 caracteres com contador (editar e novo serviço)",
    longDesc.length === 2000 && descBox.getAttribute("maxlength") === "2000" &&
    d.querySelector("#svc-desc-count-lav-basica").textContent === "2000/2000" &&
    d.querySelector("#ns-desc").getAttribute("maxlength") === "2000" &&
    d.querySelector("#ns-desc-count").textContent === "0/2000");
  ok("serviço com seção recolhível de preços por tipo (6 campos)",
    !!d.querySelector("details.prices-by-type") &&
    ["hatch","sedan","suv","picape","caminhao","moto"]
      .every(t => !!d.querySelector("#svc-pt-lav-basica-" + t)));
  d.querySelector("#svc-pt-lav-basica-suv").value = "70";
  await click('[data-action="save-service"][data-id="lav-basica"]');
  ok("descrição de 2000 salva sem truncar",
    d.querySelector("#svc-desc-lav-basica").value.length === 2000 &&
    d.querySelector("#svc-desc-lav-basica").value.includes("FIM-DESCRICAO") &&
    d.querySelector("#svc-desc-count-lav-basica").textContent === "2000/2000");
  ok("preço SUV salvo e recarregado no campo",
    d.querySelector("#svc-pt-lav-basica-suv").value === "70" &&
    txt().includes("1 tipo(s) com preço próprio"));
  // nova OS: seletor de tipo muda preço e total
  await click('[data-action="mais"]');
  await click('[data-action="tab"][data-id="ordens"]');
  await click('[data-action="new-order"]');
  ok("nova OS com seletor de tipo e preço padrão no hatch",
    !!d.querySelector("#no-vehicle-type") &&
    d.querySelector('.no-item-price[data-id="lav-basica"]').textContent.includes("50"));
  const typeSel = d.querySelector("#no-vehicle-type");
  typeSel.value = "suv";
  typeSel.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(150);
  ok("trocar pra SUV atualiza preço do serviço na OS",
    d.querySelector('.no-item-price[data-id="lav-basica"]').textContent.includes("70"));
  d.querySelector("#no-name").value = "Cliente Tipo";
  d.querySelector("#no-vehicle").value = "Jeep Compass";
  const itemBox = d.querySelector('.no-item[value="lav-basica"]');
  itemBox.click(); await sleep(150);
  ok("total da OS pelo tipo (SUV R$ 70)",
    d.querySelector("#no-total").textContent.includes("70") &&
    d.querySelector("#no-total").textContent.includes("SUV"));
  await click('[data-action="create-order"]');
  await click('[data-action="tab"][data-id="ordens"]'); // pátio estava filtrado
  ok("ordem criada guarda tipo e total aplicado",
    txt().includes("Jeep Compass") && txt().includes("SUV") && txt().includes("70"));
  await click('[data-action="logout"]');
  ok("vitrine resume descrição longa com Ver mais",
    txt().includes("Descrição editada no teste.") && !txt().includes("FIM-DESCRICAO") &&
    !!d.querySelector('[data-action="pub-desc-toggle"][data-id="lav-basica"]') &&
    txt().includes("Ver mais") &&
    !txt().includes("Lavagem externa completa com secagem"));
  await click('[data-action="pub-desc-toggle"][data-id="lav-basica"]');
  ok("Ver mais expande a descrição completa na vitrine",
    txt().includes("FIM-DESCRICAO") && txt().includes("Ver menos"));
  await click('[data-action="pub-desc-toggle"][data-id="lav-basica"]');
  ok("Ver menos recolhe a descrição na vitrine",
    !txt().includes("FIM-DESCRICAO") && txt().includes("Ver mais"));
  await click('[data-action="pub-vehicle-type"][data-id="suv"]');
  ok("vitrine SUV mostra preço do tipo (70) e resumo",
    txt().includes("70") && d.querySelector(".booking-summary").textContent.includes("SUV"));
  await click('[data-action="pub-vehicle-type"][data-id="sedan"]');
  ok("vitrine sedan sem preço próprio volta ao padrão (50)",
    d.querySelector(".booking-summary").textContent.includes("50"));

  // admin (David): painel de controle, sem área da loja
  await click('[data-action="go-login"]');
  d.querySelector("#li-user").value = "david"; d.querySelector("#li-pass").value = "demo123";
  await click('[data-action="do-login"]');
  ok("admin abre Controle do sistema, sem financeiro/clientes",
    txt().includes("Controle do sistema") && txt().includes("Validade atual") &&
    !txt().includes("CARROS NO PÁTIO") && !d.querySelector(".bottomnav"));
  const expBefore = d.querySelector("#admin-expires").dataset.date;
  await click('[data-action="admin-renew"]');
  const expAfter = d.querySelector("#admin-expires").dataset.date;
  const diffDays = Math.round((new Date(expAfter) - new Date(expBefore)) / 86400000);
  ok("admin renova +30 dias", diffDays === 30 && txt().includes("Ativa"));
  await click('[data-action="admin-block"]');
  ok("bloquear pede confirmação", txt().includes("Bloquear a área da loja agora?"));
  await click('[data-action="modal-close"]'); // Voltar não bloqueia
  ok("Voltar não bloqueia", txt().includes("Ativa"));
  await click('[data-action="admin-block"]');
  await click('[data-action="admin-block-confirm"]');
  ok("admin bloqueia (status Bloqueada)", txt().includes("Bloqueada"));
  await click('[data-action="admin-renew"]');
  ok("renovar desbloqueia", txt().includes("Ativa") && !txt().includes("Bloqueada"));
  ok("admin tem trocar senha e sair",
    !!d.querySelector('[data-action="admin-change-pass"]') && !!d.querySelector('[data-action="logout"]'));
  await click('[data-action="logout"]');
  // dono não vê controle
  await click('[data-action="go-login"]');
  d.querySelector("#li-user").value = "raian"; d.querySelector("#li-pass").value = "demo123";
  await click('[data-action="do-login"]');
  ok("dono entra na loja e não vê Controle do sistema",
    txt().includes("CARROS NO PÁTIO") && !txt().includes("Controle do sistema"));

  ok("cache interno gravado pra abertura instantânea",
    !!w.localStorage.getItem("rg-cache-internal-v1"));
  await click('[data-action="logout"]');
  ok("logout limpa cache interno e mantém cache da vitrine",
    !w.localStorage.getItem("rg-cache-internal-v1") && !!w.localStorage.getItem("rg-cache-public-v1"));

  // --- regressão: sem ?demo e sem config, NUNCA cai pra demonstração ---
  // SDK bloqueado (gstatic fora do ar) + config.js vazio: tem que usar a
  // config embutida de reserva, tentar de novo e mostrar tela de erro.
  const fs = require("fs");
  const appSrc = fs.readFileSync("app.js", "utf8");
  const cfgSrc = fs.readFileSync("config.js", "utf8");
  const apiKey = (cfgSrc.match(/apiKey:\s*"([^"]+)"/) || [])[1];
  ok("config embutida de reserva igual à do config.js",
    !!apiKey && appSrc.includes("FALLBACK_FIREBASE_CONFIG") && appSrc.includes(apiKey) &&
    appSrc.includes('projectId: "raian-garage"'));
  const blockedSdk = requestInterceptor(async (request) => {
    if (request.url.includes("/config.js")) {
      return new Response('window.RAIAN_CONFIG = { firebaseConfig: { apiKey: "", projectId: "" } };', {
        headers: { "Content-Type": "text/javascript" }
      });
    }
    if (request.url.includes("gstatic.com")) return new Response("blocked", { status: 503 });
  });
  const dom2 = await JSDOM.fromURL("http://127.0.0.1:8791/", {
    resources: { interceptors: [blockedSdk] }, runScripts: "dangerously", pretendToBeVisual: true
  });
  const d2 = dom2.window.document;
  for (let i = 0; i < 40 && !d2.body.textContent.includes("Sem conexão com o sistema"); i++) await sleep(300);
  const txt2 = d2.body.textContent;
  ok("sem demo + SDK fora do ar: tela de erro com Tentar de novo",
    txt2.includes("Sem conexão com o sistema") && txt2.includes("Verifique a internet") &&
    !!d2.querySelector('[data-action="boot-retry"]'));
  ok("sem demo + falha: nenhum banner/login/dado de demonstração",
    !txt2.includes("MODO DEMONSTRAÇÃO") && !txt2.includes("demo123") &&
    !txt2.includes("Lavagem básica") && !d2.querySelector("#li-user"));
  dom2.window.close();

  console.log(`\n${pass} passaram, ${fail} falharam`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("ERRO:", e.message); process.exit(1); });
