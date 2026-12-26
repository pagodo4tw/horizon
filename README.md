# Horizon Sunset Run

Jogo de corrida no navegador, para computador e celular, com corridas online para até 4 amigos.

- `index.html`: o jogo inteiro.
- `sw.js`, `app.webmanifest`, `icon-*.png`: instalação na Tela de Início e uso offline.
- `servidor/sala.js` e `wrangler.jsonc`: salas online, publicadas na Cloudflare com `npx wrangler deploy`.

Ao mudar `index.html`, troque também o código em `CACHE`, no `sw.js`, para os aparelhos receberem a versão nova.

Teste local: `npx wrangler dev` e abra http://localhost:8787.
