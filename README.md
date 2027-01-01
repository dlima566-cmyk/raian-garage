# Raian Garage — Estética Automotiva

Sistema de gestão da loja + link público de agendamento.
Site estático (sem build) para **GitHub Pages** + backend gratuito **Firebase**
(Google, plano Spark — não pausa por falta de uso).

**MODO DEMONSTRAÇÃO só com `?demo=1`** na URL: dados de exemplo só no
aparelho, login `raian` / `ruan`, senha `demo123`. Sem isso o app é sempre
o sistema real — se o `config.js` falhar, usa a config embutida de reserva
no `app.js`; se o SDK do Firebase não carregar (rede/CDN), mostra tela de
erro de conexão com "Tentar de novo", nunca dados de exemplo.
Com a configuração do Firebase preenchida, vira o sistema real:
login da equipe, dados salvos na nuvem, vitrine pública e fotos do checklist.

> Dica: se o navegador traduzir o console do Firebase, os nomes dos botões
> mudam de idioma, mas ficam no mesmo lugar. Em caso de dúvida, mande print.

## Colocar no ar com Firebase (uma vez só)

### 1. Criar o projeto (grátis, sem cartão)
1. Acesse https://console.firebase.google.com e entre com a conta Google.
2. **Adicionar projeto** → nome: `raian-garage` → continuar.
3. Google Analytics: pode **desativar** (não precisa) → **Criar projeto**.

### 2. Ativar login por e-mail/senha
1. Menu esquerdo: **Criação → Authentication** → **Começar**.
2. Aba **Método de login** → **E-mail/senha** → ativar o primeiro botão → **Salvar**.
3. Aba **Usuários** → **Adicionar usuário**, um de cada vez:
   - `raian@raian-garage.com` + senha do Raian
   - `ruan@raian-garage.com` + senha do Ruan
   (são e-mails de login; não precisam existir como caixa de correio)
4. Anote o **UID** de cada um (coluna "UID do usuário") — vai usar no passo 5.

### 3. Criar o banco (Firestore) e colar as regras
1. Menu esquerdo: **Criação → Firestore Database** → **Criar banco de dados**.
2. Escolha **Iniciar no modo de produção** → local `southamerica-east1` (São Paulo) → **Ativar**.
3. Aba **Regras**: apague o conteúdo, cole tudo do arquivo
   `firebase/firestore.rules` desta pasta e clique **Publicar**.

### 4. Fotos do checklist (sem custo, sem ativar nada)
Não precisa ativar o Firebase Storage (em projeto novo ele exige plano
pago). As fotos do checklist são comprimidas no próprio celular
(máx. ~1280px, JPEG) e salvas no Firestore, na coleção `photos`,
protegidas pelas mesmas regras do passo 3 — só a equipe logada acessa.

### 5. Criar os perfis da equipe (papéis)
No **Firestore Database → Dados**:
1. **Iniciar coleção** → ID da coleção: `profiles`.
2. Primeiro documento: **ID do documento = UID do Raian** (do passo 2.4), campos:
   - `name` (string): `Raian`
   - `role` (string): `dono`
3. Na coleção `profiles`, **Adicionar documento**: ID = UID do Ruan, campos:
   - `name`: `Ruan`
   - `role`: `socio`

Raian (dono) acessa tudo, inclusive Config e exclusões. Ruan (funcionário/sócio)
vê financeiro, relatórios, metas e comissões, sem a aba Config.

### 6. Registrar o app web e ligar o site
1. Na página inicial do projeto, clique no ícone **`</>`** (Web).
2. Apelido: `raian-garage-web` → **Registrar app** (não precisa Hosting).
3. O Firebase mostra um bloco `firebaseConfig = { apiKey: ..., ... }`.
   Copie os valores para o `firebaseConfig` do arquivo `config.js` desta pasta.
   Essa configuração pode ficar pública no site: quem protege os dados são
   as regras do passo 3.
4. Publique os arquivos atualizados no GitHub Pages (push na `main`).

### 7. Primeiro acesso e conferência
1. Abra o site, **Área da loja**, entre como Raian. No primeiro login o
   sistema cria sozinho a estrutura (`shop/state`), a vitrine pública
   (`shop/public`) e os dados de exemplo marcados.
2. Confira: vitrine sem login com os 5 serviços e horários de sábado/domingo;
   agendamento de teste chegando pendente na Agenda; confirmar e recusar
   (Recusar → Voltar mantém; Recusar → Sim recusa); login do Ruan vendo o
   financeiro e sem Config; checklist abrindo a câmera direto (sem galeria)
   e a foto salvando; PDF com a logo e sem CNPJ; botões de WhatsApp abrindo
   com a mensagem pronta; instalar na tela inicial (PWA).
3. Em **Config → Limpar dados de exemplo** quando for começar pra valer.
   Ajuste os preços reais em **Serviços** e desligue o aviso
   "tabela em atualização" quando a tabela estiver fechada.

## Como funciona / segurança

- **Vitrine pública** (sem login) lê só o documento `shop/public`: serviços,
  horários, contato e ocupação anonimizada (data/hora/serviço) — nunca nome,
  telefone ou placa de cliente. Esse documento é atualizado automaticamente
  toda vez que a equipe salva algo no sistema.
- **Solicitação de agendamento** cria um documento em `booking_requests`
  com campos validados pelas regras e status `pendente`; pendente não
  segura vaga. A loja confirma ou recusa na Agenda.
- **Disponibilidade real**: grade calculada pela duração do serviço,
  capacidade (2 carros), almoço 12:00–13:30, sábado/domingo 07:00–18:00,
  antecedência mínima, janela de 30 dias e dias bloqueados.
- **Plano B**: se a vitrine ou o envio falhar por conexão, o cliente vê o
  botão **Agendar pelo WhatsApp** com a mensagem pronta — agendamento não
  se perde.
- **Checklist**: foto só pela câmera na hora (sem galeria), comprimida
  no celular e salva no Firestore (coleção `photos`), acessível só para
  a equipe logada. A ordem guarda só o id da foto.
- **Senhas**: ficam no Firebase Authentication. Esqueceu? Como os e-mails
  são só de login, a troca é pelo console: Authentication → Usuários →
  menu do usuário → redefinir senha / excluir e recriar (recriando, o UID
  muda: atualize o documento em `profiles`).
- **Backup**: de tempos em tempos, exporte os dados — Firestore Database →
  Dados → documento `shop/state` (copie o conteúdo) ou use
  Configurações do projeto → Contas de serviço / exportação do Firestore.
  Guarde a cópia fora do Firebase.
- **Limites do plano grátis (Spark)**: folgados para uma loja (50 mil
  leituras/dia e 1 GB no Firestore, fotos incluídas). Sem pausa por
  inatividade — pode ficar a semana fechada que o fim de semana funciona.

## Arquivos

| Arquivo | O quê |
|---|---|
| `index.html`, `styles.css`, `app.js` | o sistema inteiro (vitrine + área da loja) |
| `config.js` | `firebaseConfig` (editar sem rebuild; se falhar, vale a reserva embutida no app.js) |
| `firebase/firestore.rules` | regras de segurança do banco (colar no console) |
| `assets/` | logo e ícones |
| `manifest.webmanifest`, `sw.js` | instalar na tela inicial (PWA) + cache |
| `tests/logic.test.js` | testes da lógica: `node tests/logic.test.js` |
| `tests/flow.test.js` | testes de fluxo em modo demo (jsdom, servidor local na 8791) |
