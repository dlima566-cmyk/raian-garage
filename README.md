# Raian Garage — versão limpa (fora do Muse)

Sistema de gestão + agendamento online da **Raian Garage — Estética Automotiva**.
Site estático (sem build) para **GitHub Pages** + backend gratuito **Supabase**
(Auth + Postgres com RLS + Storage para fotos do checklist).

> ⚠️ Enquanto o `config.js` estiver vazio, o app abre em **MODO DEMONSTRAÇÃO**
> (dados de exemplo só naquele aparelho; login `raian`/`ruan`, senha `demo123`).
> Não use o modo demo com dados reais da loja.

## Passo a passo para colocar no ar (David)

### 1. Criar o projeto no Supabase (grátis)
1. Acesse https://supabase.com → **Start your project** → crie conta (pode ser com GitHub).
2. **New project**: nome `raian-garage`, crie uma senha forte para o banco (guarde),
   região **South America (São Paulo)** se aparecer.
3. Aguarde o projeto ficar pronto (~2 min).

### 2. Criar as tabelas e a segurança
1. No menu do projeto: **SQL Editor** → **New query**.
2. Abra o arquivo `supabase/schema.sql` desta pasta, copie **tudo**, cole e clique **Run**.
3. Deve terminar sem erro. Isso cria tabelas, RLS, funções da vitrine,
   bucket privado de fotos e já cadastra serviços/horários da loja.

### 3. Criar os acessos do Raian e do Ruan
1. Menu **Authentication → Users → Add user → Create new user**:
   - Raian: e-mail dele + senha que ele vai usar (marque *Auto Confirm User*).
   - Ruan: e-mail dele + senha dele (marque *Auto Confirm User*).
2. Ainda em **Users**, copie o **UID** de cada um.
3. Volte ao **SQL Editor**, cole o trecho abaixo trocando os UUIDs, e **Run**:

```sql
insert into public.profiles (id, name, role) values
  ('UUID-DO-RAIAN', 'Raian', 'dono'),
  ('UUID-DO-RUAN',  'Ruan',  'socio')
on conflict (id) do update set name = excluded.name, role = excluded.role;
```

- **Raian (dono)**: tudo, inclusive configurações, acessos e exclusões.
- **Ruan (funcionário/sócio)**: vê financeiro, relatórios, metas e comissões;
  não mexe em configurações nem exclui registros sensíveis.
- Trocar senha depois: **Authentication → Users** (ou "Forgot password" se
  configurar e-mail; por padrão, o David redefine pelo painel).

### 4. Ligar o site ao Supabase
1. No Supabase: **Settings → API**. Copie **Project URL** e a chave **anon public**.
2. Abra `config.js` nesta pasta e cole:

```js
window.RAIAN_CONFIG = {
  supabaseUrl: "https://SEU-PROJETO.supabase.co",
  supabaseAnonKey: "eyJ... (chave anon)"
};
```

A chave **anon pode** ficar no site — quem protege os dados é o RLS.
**NUNCA** cole a chave `service_role` no site nem no GitHub.

### 5. Publicar no GitHub Pages
1. Crie um repositório novo (ex.: `raian-garage`) na conta `dlima566-cmyk`.
2. Envie **todos os arquivos desta pasta** para a raiz do repositório
   (index.html na raiz — não dentro de subpasta).
3. No repositório: **Settings → Pages → Source: Deploy from a branch**,
   branch `main`, pasta `/ (root)` → **Save**.
4. Em ~1 min o site fica em `https://dlima566-cmyk.github.io/raian-garage/`
   (troque `raian-garage` pelo nome do repo). Ao atualizar arquivos,
   o celular pode mostrar a versão antiga: feche e reabra, ou acrescente
   `?v=2` no link na primeira divulgação de cada atualização.

### 6. Testar com o Raian (antes de divulgar)
- [ ] Abrir o link no celular dele (sem Muse): vitrine com logo, serviços e horários.
- [ ] Solicitar um agendamento de teste como cliente → aparece em **Agenda** como pendente.
- [ ] Entrar como Raian, confirmar → vira ordem no **Pátio**; testar **Recusar → Voltar** e **Recusar → Sim**.
- [ ] Entrar como Ruan: financeiro visível, sem aba **Config**.
- [ ] Checklist: **Tirar foto agora** abre a câmera direto (sem galeria) e a foto salva.
- [ ] Gerar **PDF/imprimir** de uma ordem e conferir logo/dados.
- [ ] Botões de WhatsApp abrem com a mensagem pronta.
- [ ] Ajustar preços reais em **Serviços** e desligar o aviso "tabela em atualização".
- [ ] Instalar na tela inicial (menu do navegador → *Adicionar à tela inicial*).

## Como funciona / segurança

- **Cliente (sem conta)**: só enxerga a vitrine (logo, serviços, horários,
  contato) e os horários livres. Não vê agenda, clientes nem financeiro:
  o banco nem deixa o público ler as tabelas — só duas funções controladas
  (`get_public_shop`, `submit_booking`), e a solicitação é validada no
  servidor (dia aberto, almoço, antecedência, capacidade).
- **Disponibilidade real**: calculada por duração do serviço, capacidade
  (2 carros), almoço 12:00–13:30, sábado/domingo 07:00–18:00, dias
  bloqueados, passado e antecedência mínima de 60 min. Solicitação
  pendente **não** segura vaga; ao confirmar, o sistema revalida e avisa
  se lotou (encaixe só com confirmação).
- **Checklist só com câmera ao vivo** (`capture="environment"`, sem galeria):
  foto como prova do estado do carro na entrada. Fotos ficam em bucket
  **privado** do Supabase, acessível só para a equipe logada.
- **WhatsApp**: botões abrem o WhatsApp com mensagem pronta (grátis).
  Envio automático exigiria a API oficial paga — não está incluído.
- **Dados**: estado operacional em `app_state` (JSON) + `booking_requests`,
  tudo com RLS por papel. Backup: Supabase faz backup diário no plano pago;
  no grátis, exporte de vez em quando em **Table Editor → app_state → Export**
  (ou peça para o Black montar uma rotina de exportação).
- **Preços atuais são fictícios** (R$ 50/90/120/80/180) e editáveis em
  **Serviços**; a vitrine avisa "tabela em atualização" até desligarem.
- **Sem CNPJ** por enquanto: o campo existe em Config, vazio não aparece
  na vitrine nem no PDF.

## Arquivos

| Arquivo | O quê |
|---|---|
| `index.html`, `styles.css`, `app.js` | o app inteiro (vitrine + área da loja) |
| `config.js` | URL + chave anon do Supabase (editar sem rebuild) |
| `manifest.webmanifest`, `sw.js`, `assets/` | PWA instalável + logo/ícones |
| `supabase/schema.sql` | banco, RLS, funções, bucket e seed da loja |
| `tests/logic.test.js` | testes da disponibilidade/comissão (`node tests/logic.test.js`) |
