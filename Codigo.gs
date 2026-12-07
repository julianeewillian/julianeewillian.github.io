/* =====================================================================
   BACKEND GRATUITO DO SITE DE CASAMENTO — Google Apps Script
   ---------------------------------------------------------------------
   Guarda RSVP (lista fechada: cada convite já traz o nome de cada pessoa), recados e avisos de presentes
   numa Planilha do Google. Veja o passo 3 do Guia para instalar.

   1) Cole este código em Extensões > Apps Script da sua planilha.
   2) Rode a função "configurarPlanilha" uma vez (botão ▶ Executar).
   3) Implante como "App da Web" (acesso: Qualquer pessoa).
   ===================================================================== */

const PRAZO_RSVP = new Date('2027-03-14T23:59:59-03:00');  // depois disso o RSVP fecha
const LIMITE_POR_PRESENTE = 3;  // depois de informado 3 vezes, o presente some da lista do site
const MODERAR_RECADOS = false;  // false = o recado aparece na hora no site (true = só depois de marcar "Aprovado")
const URL_DO_SITE = 'https://julianeewillian.com.br/';  // endereço do site (usado para gerar os links dos convites)
const EMAIL_AVISOS = '';        // e-mail que recebe os pedidos de link do cartão (vazio = o Gmail dono da planilha)
const NOME_NOIVO = 'Willian';   // quem assina a mensagem com o link do cartão

const ABA = {
  convidados: 'Convidados',
  respostas: 'Respostas',
  presentes: 'Presentes',
  recados: 'Recados',
  painel: 'Painel',
  pedidos: 'Pedidos de cartão'
};
/* Colunas da aba "Pedidos de cartão" */
const PED = { data: 1, pedido: 2, presente: 3, valor: 4, nome: 5, whatsapp: 6, email: 7, link: 8, status: 9, enviarWa: 10, idPresente: 11 };

/* ------------------------------------------------------------------ */
/*  Rotas                                                              */
/* ------------------------------------------------------------------ */
function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'lookup') return json(buscarConvite_(p.codigo));
    if (p.action === 'recados') return json(listarRecados_());
    if (p.action === 'presentes') return json(contarPresentes_());
    if (p.action === 'pedido') return json(statusPedido_(p.id));
    return json({ ok: true, status: 'API do casamento funcionando 💍' });
  } catch (err) {
    return json({ ok: false, erro: 'Erro no servidor: ' + err.message });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = JSON.parse(e.postData.contents || '{}');
    if (d.tipo === 'rsvp') return json(salvarRsvp_(d));
    if (d.tipo === 'presente') return json(salvarPresente_(d));
    if (d.tipo === 'recado') return json(salvarRecado_(d));
    if (d.tipo === 'pedidoCartao') return json(salvarPedidoCartao_(d));
    return json({ ok: false, erro: 'Tipo inválido.' });
  } catch (err) {
    return json({ ok: false, erro: 'Erro no servidor: ' + err.message });
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/*  RSVP                                                               */
/* ------------------------------------------------------------------ */
function buscarConvite_(codigo) {
  const cod = normCodigo_(codigo);
  if (!cod) return { ok: false, erro: 'Digite o código do convite.' };
  const conv = acharConvidado_(cod);
  if (!conv) return { ok: false, erro: 'Código não encontrado. Confira o convite e tente de novo.' };
  return { ok: true, convidado: { codigo: conv.codigo, nome: conv.nome, pessoas: conv.pessoas }, resposta: acharResposta_(cod) };
}

function salvarRsvp_(d) {
  if (new Date() > PRAZO_RSVP) return { ok: false, erro: 'O prazo de confirmação terminou.' };
  const cod = normCodigo_(d.codigo);
  const conv = acharConvidado_(cod);
  if (!conv) return { ok: false, erro: 'Convite não encontrado.' };

  // Só vale quem está na lista do convite (lista fechada).
  // d.vao = [{ nome, crianca }]  — crianca = menor de 8 anos, marcado pelo convidado
  const pedidos = {};
  (Array.isArray(d.vao) ? d.vao : []).forEach(x => {
    const nome = String(typeof x === 'object' ? x.nome : x).trim().toLowerCase();
    if (nome) pedidos[nome] = typeof x === 'object' ? !!x.crianca : null;
  });
  const vao = d.presenca === 'Sim'
    ? conv.pessoas.filter(p => p.nome.toLowerCase() in pedidos)
        .map(p => ({ nome: p.nome, crianca: pedidos[p.nome.toLowerCase()] === null ? p.crianca : pedidos[p.nome.toLowerCase()] }))
    : [];
  if (d.presenca === 'Sim' && !vao.length) return { ok: false, erro: 'Marque pelo menos uma pessoa que vai.' };
  const nomesVao = vao.map(p => p.nome);
  const naoVao = conv.pessoas.filter(p => nomesVao.indexOf(p.nome) < 0);
  const presenca = vao.length ? 'Sim' : 'Não';
  const rotulo = p => p.nome + (p.crianca ? ' (criança até 8 anos)' : '');
  const linha = [
    new Date(), conv.codigo, conv.nome, presenca,
    vao.map(rotulo).join(', '), naoVao.map(rotulo).join(', '),
    vao.filter(p => p.crianca).length, vao.filter(p => !p.crianca).length, vao.length,
    limpa_(d.telefone, 20), limpa_(d.mensagem, 600),
    JSON.stringify(vao)
  ];

  const sh = aba_(ABA.respostas);
  const row = linhaDaResposta_(sh, conv.codigo);
  if (row) sh.getRange(row, 1, 1, linha.length).setValues([linha]);
  else sh.appendRow(linha);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/*  Presentes e recados                                                */
/* ------------------------------------------------------------------ */
function salvarPresente_(d) {
  // Sempre registra (o convidado já pagou); o limite só esconde o presente do site.
  aba_(ABA.presentes).appendRow([
    new Date(), limpa_(d.presente, 100), Number(d.valor) || 0, limpa_(d.forma, 20),
    limpa_(d.nome, 80), limpa_(d.mensagem, 500), limpa_(d.codigo, 12), false, limpa_(d.id, 30)
  ]);
  return { ok: true, contagem: contarPresentes_().contagem, limite: LIMITE_POR_PRESENTE };
}

/* Quantas vezes cada presente foi informado. Para liberar um presente de novo,
   apague a linha do aviso na aba Presentes. */
function contarPresentes_() {
  const sh = aba_(ABA.presentes), last = sh.getLastRow(), contagem = {};
  if (last >= 2) {
    sh.getRange(2, 9, last - 1, 1).getValues().forEach(r => {
      const id = String(r[0] || '').trim();
      if (id) contagem[id] = (contagem[id] || 0) + 1;
    });
  }
  return { ok: true, contagem: contagem, limite: LIMITE_POR_PRESENTE };
}

function salvarRecado_(d) {
  const nome = limpa_(d.nome, 80), msg = limpa_(d.mensagem, 600);
  if (!nome || !msg) return { ok: false, erro: 'Preencha nome e mensagem.' };
  aba_(ABA.recados).appendRow([new Date(), nome, msg, !MODERAR_RECADOS]);
  return { ok: true, moderado: MODERAR_RECADOS };
}

function listarRecados_() {
  const v = aba_(ABA.recados).getDataRange().getValues().slice(1);
  const recados = v.filter(r => r[3] === true && r[2])
                   .reverse().slice(0, 200)
                   .map(r => ({ nome: String(r[1]), mensagem: String(r[2]) }));
  return { ok: true, recados };
}

/* ------------------------------------------------------------------ */
/*  Pedidos de link do cartão (o "robô")                               */
/*  1. O convidado pede no site → linha nova na aba + e-mail para vocês */
/*  2. Vocês colam o link do PicPay na coluna "Link do PicPay"          */
/*  3. A planilha manda o link por e-mail ao convidado e cria o botão   */
/*     "Enviar no WhatsApp" com a mensagem pronta para ele              */
/* ------------------------------------------------------------------ */
function salvarPedidoCartao_(d) {
  const nome = limpa_(d.nome, 80);
  const email = limpa_(d.email, 100).toLowerCase();
  const wa = String(d.whatsapp || '').replace(/\D/g, '').slice(0, 15);
  const valor = Number(d.valor) || 0;
  if (!nome) return { ok: false, erro: 'Escreva seu nome.' };
  if (!email && !wa) return { ok: false, erro: 'Informe seu WhatsApp ou seu e-mail para receber o link.' };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, erro: 'Confira o e-mail.' };
  if (wa && (wa.length < 10 || wa.length > 13)) return { ok: false, erro: 'Confira o WhatsApp, com DDD.' };
  if (valor <= 0) return { ok: false, erro: 'Valor inválido.' };

  const sh = abaPedidos_();
  const usados = new Set(sh.getLastRow() > 1 ? sh.getRange(2, PED.pedido, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0])) : []);
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id; do { id = ''; for (let k = 0; k < 6; k++) id += chars[Math.floor(Math.random() * chars.length)]; } while (usados.has(id));

  sh.appendRow([new Date(), id, limpa_(d.presente, 100), valor, nome, wa ? formataTel_(wa) : '', email, '', '⏳ aguardando link', '', limpa_(d.id, 30)]);

  // Aviso para os noivos
  try {
    const para = EMAIL_AVISOS || Session.getEffectiveUser().getEmail();
    const url = SpreadsheetApp.getActiveSpreadsheet().getUrl() + '#gid=' + sh.getSheetId();
    const valorTxt = 'R$ ' + valor.toFixed(2).replace('.', ',');
    MailApp.sendEmail({
      to: para,
      subject: '💳 Pedido de link: ' + limpa_(d.presente, 100) + ' (' + valorTxt + ')',
      htmlBody: '<p><b>' + esc_(nome) + '</b> quer dar o presente <b>' + esc_(limpa_(d.presente, 100)) + '</b> no cartão.</p>' +
        '<p>Valor do link no PicPay: <b>' + valorTxt + '</b> (até 6x sem juros)<br>' +
        'WhatsApp: ' + (wa ? formataTel_(wa) : '—') + '<br>E-mail: ' + (email || '—') + '<br>Pedido: ' + id + '</p>' +
        '<p>1. Crie o link no PicPay com esse valor.<br>2. Cole o link na aba <b>Pedidos de cartão</b>, coluna <b>Link do PicPay</b>, na linha do pedido ' + id + '.<br>' +
        '3. Pronto: o convidado recebe por e-mail e aparece o botão <b>📲 Enviar no WhatsApp</b> na mesma linha.</p>' +
        '<p><a href="' + url + '">Abrir a planilha</a></p>'
    });
  } catch (err) { console.error('Falha ao enviar o aviso do pedido: ' + err.message); /* o pedido fica salvo mesmo se o e-mail falhar */ }
  return { ok: true, pedido: id };
}

/* O site consulta se o link já foi colado */
function statusPedido_(id) {
  const cod = String(id || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cod) return { ok: false };
  const sh = abaPedidos_(), last = sh.getLastRow();
  if (last < 2) return { ok: true, status: 'nao_encontrado' };
  const v = sh.getRange(2, 1, last - 1, PED.idPresente).getValues();
  for (let i = v.length - 1; i >= 0; i--) {
    if (String(v[i][PED.pedido - 1]) === cod) {
      const link = String(v[i][PED.link - 1] || '').trim();
      return /^https:\/\//i.test(link) ? { ok: true, status: 'pronto', link: link } : { ok: true, status: 'aguardando' };
    }
  }
  return { ok: true, status: 'nao_encontrado' };
}

/* Gatilho instalável: roda quando vocês colam o link na planilha */
function aoEditar(e) {
  if (!e || !e.range) return;
  const sh = e.range.getSheet();
  if (sh.getName() !== ABA.pedidos) return;
  const r0 = e.range.getRow(), c0 = e.range.getColumn(), nr = e.range.getNumRows(), nc = e.range.getNumColumns();
  if (c0 > PED.link || c0 + nc - 1 < PED.link) return;
  for (let r = Math.max(r0, 2); r < r0 + nr; r++) enviarLink_(sh, r);
}

/* Também dá para reenviar pelo menu, para a linha selecionada */
function reenviarLinkSelecionado() {
  const sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== ABA.pedidos) { SpreadsheetApp.getUi().alert('Abra a aba "' + ABA.pedidos + '" e clique na linha do pedido.'); return; }
  enviarLink_(sh, sh.getActiveCell().getRow(), true);
}

function enviarLink_(sh, row, forcar) {
  if (row < 2) return;
  const v = sh.getRange(row, 1, 1, PED.idPresente).getValues()[0];
  const link = String(v[PED.link - 1] || '').trim();
  if (!/^https:\/\//i.test(link)) { if (link) sh.getRange(row, PED.status).setValue('⚠️ o link precisa começar com https://'); return; }
  const nome = String(v[PED.nome - 1]), primeiro = nome.split(' ')[0];
  const presente = String(v[PED.presente - 1]);
  const valorTxt = 'R$ ' + Number(v[PED.valor - 1]).toFixed(2).replace('.', ',');
  const email = String(v[PED.email - 1] || '').trim();
  const wa = String(v[PED.whatsapp - 1] || '').replace(/\D/g, '');
  const status = [];

  const texto = 'Oi, ' + primeiro + '! Aqui é o ' + NOME_NOIVO + ' 💍 Muito obrigado pelo carinho! ' +
    'Este é o link seguro do PicPay para o presente "' + presente + '" (' + valorTxt + ', em até 6x sem juros): ' + link +
    ' Depois de pagar, volte ao site e toque em "Sim, já paguei" para mandar seu cartão para a gente: ' + (URL_DO_SITE || '');

  if (email) {
    try {
      MailApp.sendEmail({
        to: email,
        subject: 'Seu link para o presente da Juliane & Willian 💍',
        htmlBody: '<div style="font-family:Georgia,serif;color:#1C2B5A;font-size:16px;line-height:1.5">' +
          '<p>Oi, ' + esc_(primeiro) + '!</p><p>Muito obrigado pelo carinho! Aqui está o link seguro do PicPay para o presente <b>' + esc_(presente) + '</b>:</p>' +
          '<p style="margin:22px 0"><a href="' + link + '" style="background:#1C2B5A;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none">🔒 Pagar ' + valorTxt + ' no cartão</a></p>' +
          '<p style="font-size:14px;color:#555">Dá para parcelar em até 6x sem juros. Os dados do cartão são digitados na página do PicPay.</p>' +
          '<p>Depois de pagar, volte ao <a href="' + (URL_DO_SITE || '#') + '#presentes">site</a> e toque em <b>Sim, já paguei</b> para nos mandar seu cartão. 💌</p>' +
          '<p>Com carinho,<br>Juliane &amp; Willian</p></div>'
      });
      status.push('✉️ e-mail enviado');
    } catch (err) { console.error('Falha ao enviar o e-mail com o link: ' + err.message); status.push('⚠️ e-mail não enviado (' + err.message + ')'); }
  }
  if (wa) {
    const num = wa.length <= 11 ? '55' + wa : wa;
    // api.whatsapp.com (e não wa.me) para os emojis chegarem certinhos
    const url = 'https://api.whatsapp.com/send?phone=' + num + '&text=' + encodeURIComponent(texto);
    sh.getRange(row, PED.enviarWa).setRichTextValue(SpreadsheetApp.newRichTextValue().setText('📲 Enviar no WhatsApp').setLinkUrl(url).build());
    status.push('📲 toque em "Enviar no WhatsApp"');
  }
  sh.getRange(row, PED.status).setValue(status.join(' · ') || 'link salvo (aparece no site)');
}

function abaPedidos_() {
  const sh = aba_(ABA.pedidos);
  if (sh.getLastRow() < 1) {
    const h = ['Data', 'Pedido', 'Presente', 'Valor no cartão (R$)', 'Nome', 'WhatsApp', 'E-mail', 'Link do PicPay (cole aqui)', 'Situação', 'WhatsApp do convidado', '(id do presente)'];
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#1C2B5A').setFontColor('#ffffff');
    sh.getRange(1, PED.link).setBackground('#8A3343');
    sh.setFrozenRows(1);
    sh.getRange('D:D').setNumberFormat('R$ #,##0.00');
    sh.setColumnWidth(PED.presente, 220); sh.setColumnWidth(PED.link, 300); sh.setColumnWidth(PED.status, 230); sh.setColumnWidth(PED.enviarWa, 170);
    sh.getRange(1, PED.link).setNote('Crie o link no PicPay com o valor da coluna D e cole aqui. A planilha manda o link por e-mail ao convidado e cria o botão de WhatsApp ao lado.');
  }
  return sh;
}

/* Rode UMA vez (menu 💍 Casamento): cria a aba e liga o envio automático dos links */
function ativarPedidosCartao() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  abaPedidos_();
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'aoEditar').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('aoEditar').forSpreadsheet(ss).onEdit().create();
  ss.toast('Pedidos de cartão ativados! Os links colados na aba "' + ABA.pedidos + '" são enviados sozinhos.', '💍 Pronto', 8);
}

/* ------------------------------------------------------------------ */
/*  Aviso automático 2x por dia (8h e 18h) dos pedidos sem link        */
/*  Roda nos servidores do Google — funciona com o computador desligado */
/* ------------------------------------------------------------------ */
function avisarPedidosPendentes() {
  const sh = abaPedidos_(), last = sh.getLastRow();
  if (last < 2) return;
  const v = sh.getRange(2, 1, last - 1, PED.idPresente).getValues();
  const agora = new Date();
  const pend = v.filter(r => String(r[PED.nome - 1]).trim() && !String(r[PED.link - 1]).trim());
  if (!pend.length) return; // sem pendências, sem e-mail

  const tz = Session.getScriptTimeZone();
  const linhas = pend.map(r => {
    const data = r[PED.data - 1] instanceof Date ? r[PED.data - 1] : null;
    const horas = data ? Math.floor((agora - data) / 36e5) : 0;
    const valorTxt = 'R$ ' + Number(r[PED.valor - 1]).toFixed(2).replace('.', ',');
    return '<tr' + (horas >= 24 ? ' style="background:#FBEAEA"' : '') + '>' +
      '<td style="padding:6px 10px">' + esc_(r[PED.nome - 1]) + '</td>' +
      '<td style="padding:6px 10px">' + esc_(r[PED.presente - 1]) + '</td>' +
      '<td style="padding:6px 10px;white-space:nowrap"><b>' + valorTxt + '</b></td>' +
      '<td style="padding:6px 10px">' + esc_(r[PED.pedido - 1]) + '</td>' +
      '<td style="padding:6px 10px;white-space:nowrap">' + (data ? Utilities.formatDate(data, tz, 'dd/MM HH:mm') : '') +
      (horas >= 24 ? ' ⚠️ há ' + Math.floor(horas / 24) + ' dia(s)' : '') + '</td></tr>';
  }).join('');

  const para = EMAIL_AVISOS || Session.getEffectiveUser().getEmail();
  const url = SpreadsheetApp.getActiveSpreadsheet().getUrl() + '#gid=' + sh.getSheetId();
  MailApp.sendEmail({
    to: para,
    subject: '💳 ' + pend.length + (pend.length > 1 ? ' pedidos aguardando' : ' pedido aguardando') + ' link do PicPay',
    htmlBody: '<div style="font-family:Arial,sans-serif;color:#1C2B5A;font-size:15px">' +
      '<p>Estes convidados estão esperando o link para pagar o presente no cartão:</p>' +
      '<table style="border-collapse:collapse;font-size:14px" border="1" bordercolor="#ddd">' +
      '<tr style="background:#1C2B5A;color:#fff"><th style="padding:6px 10px">Convidado</th><th style="padding:6px 10px">Presente</th>' +
      '<th style="padding:6px 10px">Valor do link</th><th style="padding:6px 10px">Pedido</th><th style="padding:6px 10px">Pedido em</th></tr>' +
      linhas + '</table>' +
      '<p>1. Crie o link no PicPay com o valor indicado (até 6x, recebimento em 31 dias).<br>' +
      '2. Cole na coluna <b>Link do PicPay</b> da aba <b>Pedidos de cartão</b>, na linha do pedido.<br>' +
      '3. O e-mail e o botão de WhatsApp para o convidado são gerados sozinhos.</p>' +
      '<p><a href="' + url + '">Abrir a aba Pedidos de cartão</a></p></div>'
  });
}

/* Rode UMA vez (menu 💍 Casamento): liga o aviso das 8h e das 18h */
function ativarAvisoDiario() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'avisarPedidosPendentes').forEach(t => ScriptApp.deleteTrigger(t));
  [8, 18].forEach(h => ScriptApp.newTrigger('avisarPedidosPendentes').timeBased().atHour(h).everyDays(1).inTimezone('America/Sao_Paulo').create());
  try { SpreadsheetApp.getActiveSpreadsheet().toast('Aviso ligado: todo dia entre 8h e 9h e entre 18h e 19h, se houver pedido sem link, chega um e-mail.', '💍 Pronto', 8); } catch (e) {}
  return 'Aviso diário ativado';
}

function formataTel_(d) {
  d = String(d).replace(/\D/g, '');
  if (d.length === 13 && d.indexOf('55') === 0) d = d.slice(2);
  if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
  if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
  return d;
}

function esc_(t) { return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ------------------------------------------------------------------ */
/*  Auxiliares                                                         */
/* ------------------------------------------------------------------ */
/* "Carlos Silva; Ana Silva; Pedro Silva (criança)" → lista de pessoas */
function lerPessoas_(texto, nomeConvite) {
  const partes = String(texto || '').split(/[;\n]+/).map(t => t.trim()).filter(Boolean);
  const lista = partes.length ? partes : [String(nomeConvite || '').trim()];
  return lista.map(t => {
    const crianca = /\(\s*crian[cç]a\s*\)/i.test(t);
    return { nome: t.replace(/\(\s*crian[cç]a\s*\)/ig, '').replace(/\s+/g, ' ').trim(), crianca: crianca };
  }).filter(p => p.nome);
}

function acharConvidado_(cod) {
  const v = aba_(ABA.convidados).getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (normCodigo_(v[i][0]) === cod && cod) {
      const nome = String(v[i][1]).trim();
      return { codigo: cod, nome: nome, pessoas: lerPessoas_(v[i][2], nome) };
    }
  }
  return null;
}

function acharResposta_(cod) {
  const sh = aba_(ABA.respostas);
  const row = linhaDaResposta_(sh, cod);
  if (!row) return null;
  const r = sh.getRange(row, 1, 1, 12).getValues()[0];
  let vao = [];
  try { vao = JSON.parse(r[11] || '[]'); } catch (e) {}
  return {
    data: r[0] instanceof Date ? r[0].toISOString() : '', presenca: r[3], total: r[8],
    telefone: String(r[9]), mensagem: String(r[10]), vao: vao
  };
}

function linhaDaResposta_(sh, cod) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const cods = sh.getRange(2, 2, last - 1, 1).getValues();
  for (let i = 0; i < cods.length; i++) if (normCodigo_(cods[i][0]) === cod) return i + 2;
  return 0;
}

function normCodigo_(c) { return String(c || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); }

/* Remove espaços extras, limita tamanho e impede "injeção de fórmulas" */
function limpa_(s, max) {
  let t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 200);
  if (/^[=+\-@]/.test(t)) t = "'" + t;
  return t;
}

function aba_(nome) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(nome) || ss.insertSheet(nome);
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* =====================================================================
   MENU "💍 Casamento" NA PLANILHA
   Depois da primeira configuração, aparece um menu "💍 Casamento" no topo
   da planilha — não é preciso voltar ao Apps Script para gerar códigos.
   ===================================================================== */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('💍 Casamento')
    .addItem('Gerar códigos e links dos convites', 'gerarCodigos')
    .addItem('Ativar pedidos de link do cartão (uma vez)', 'ativarPedidosCartao')
    .addItem('Reenviar link do pedido selecionado', 'reenviarLinkSelecionado')
    .addItem('Ativar aviso diário de pedidos sem link (uma vez)', 'ativarAvisoDiario')
    .addItem('Ver agora os pedidos sem link (manda e-mail)', 'avisarPedidosPendentes')
    .addItem('Refazer o painel de totais', 'montarPainel')
    .addSeparator()
    .addItem('Configurar planilha (só na primeira vez)', 'configurarPlanilha')
    .addToUi();
}

/* =====================================================================
   FUNÇÕES PARA RODAR MANUALMENTE (menu ▶ Executar)
   ===================================================================== */

/* Cria as abas, cabeçalhos, exemplos e o painel de resumo. Rode UMA vez. */
function configurarPlanilha() {
  const cab = (sh, h, cor) => {
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground(cor).setFontColor('#ffffff');
    sh.setFrozenRows(1);
  };

  const conv = aba_(ABA.convidados);
  if (conv.getLastRow() < 1) {
    cab(conv, ['Código', 'Nome do convite', 'Pessoas do convite (separe com ; e marque (criança))', 'Telefone', 'Link do convite', 'Mensagem pronta para WhatsApp', 'Respondeu?'], '#1C2B5A');
    conv.getRange(2, 1, 3, 4).setValues([
      ['', 'Família Silva', 'Carlos Silva; Ana Silva; Pedro Silva (criança)', ''],
      ['', 'Maria e José', 'Maria Souza; José Souza', ''],
      ['', 'João Pereira', 'João Pereira', '']
    ]);
    conv.getRange('C1').setNote('Escreva o nome de cada pessoa convidada, separados por ponto e vírgula (;).\nOpcional: escreva (criança) depois do nome de quem tem menos de 8 anos; ele já aparece marcado no site, e o convidado pode corrigir.\nEx.: Carlos Silva; Ana Silva; Pedro Silva (criança)');
    conv.setColumnWidth(2, 220); conv.setColumnWidth(3, 420); conv.setColumnWidth(5, 320); conv.setColumnWidth(6, 360);
  }

  const resp = aba_(ABA.respostas);
  if (resp.getLastRow() < 1) {
    cab(resp, ['Data', 'Código', 'Convite', 'Presença', 'Quem vai', 'Quem não vai', 'Crianças até 8 anos', 'Adultos', 'Total de pessoas', 'WhatsApp', 'Mensagem', '(dados técnicos)'], '#8A3343');
    resp.hideColumns(12);
  }

  const pres = aba_(ABA.presentes);
  if (pres.getLastRow() < 1) {
    cab(pres, ['Data', 'Presente', 'Valor (R$)', 'Forma', 'Nome do convidado', 'Mensagem', 'Código', 'Conferido no extrato?', '(id do presente)'], '#B8996A');
    pres.getRange('C:C').setNumberFormat('R$ #,##0.00');
    pres.getRange('H2:H1000').insertCheckboxes();
    pres.setColumnWidth(9, 110);
  }

  const rec = aba_(ABA.recados);
  if (rec.getLastRow() < 1) {
    cab(rec, ['Data', 'Nome', 'Mensagem', 'Aprovado'], '#B5838D');
    rec.getRange('D2:D2000').insertCheckboxes();
    rec.setColumnWidth(3, 420);
  }

  montarPainel();

  gerarCodigos();
  ativarPedidosCartao();
  SpreadsheetApp.getActiveSpreadsheet().setActiveSheet(conv);
  onOpen();
  SpreadsheetApp.getActive().toast('Planilha configurada! Agora implante como App da Web.', '💍 Pronto', 8);
}

/* Planilha em português usa ";" entre os argumentos das fórmulas; em inglês, ",". */
function fml_(f) {
  const loc = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetLocale() || '';
  if (/^en/i.test(loc)) return f;
  let out = '', aspas = false;
  for (const ch of f) { if (ch === '"') aspas = !aspas; out += (!aspas && ch === ',') ? ';' : ch; }
  return out;
}

/* Monta (ou refaz) a aba Painel com os totais. As fórmulas vão por setFormulas,
   que entende vírgula como separador mesmo com a planilha em português. */
function montarPainel() {
  abaPedidos_();
  const pn = aba_(ABA.painel);
  pn.clear();
  pn.getRange('A1').setValue('Painel do casamento 💍').setFontSize(16).setFontWeight('bold');
  const linhas = [
    ['Convites cadastrados', '=COUNTA(Convidados!B2:B)'],
    ['Pessoas convidadas', '=SUMPRODUCT((LEN(TRIM(Convidados!C2:C))>0)*(LEN(Convidados!C2:C)-LEN(SUBSTITUTE(Convidados!C2:C,";",""))+1))'],
    ['Convites respondidos', '=COUNTA(Respostas!B2:B)'],
    ['Convites sem resposta', '=B2-B4'],
    ['✅ Pessoas confirmadas', '=SUMIF(Respostas!D2:D,"Sim",Respostas!I2:I)'],
    ['   adultos', '=SUMIF(Respostas!D2:D,"Sim",Respostas!H2:H)'],
    ['   crianças até 8 anos', '=SUMIF(Respostas!D2:D,"Sim",Respostas!G2:G)'],
    ['⏳ Pessoas ainda sem resposta', '=SUMPRODUCT((LEN(TRIM(Convidados!C2:C))>0)*(COUNTIF(Respostas!B2:B,Convidados!A2:A)=0)*(LEN(Convidados!C2:C)-LEN(SUBSTITUTE(Convidados!C2:C,";",""))+1))'],
    ['❌ Convites que não irão', '=COUNTIF(Respostas!D2:D,"Não")'],
    ['🎁 Presentes informados', '=COUNTA(Presentes!B2:B)'],
    ['🎁 Total informado (R$)', '=SUM(Presentes!C2:C)'],
    ['💳 Pedidos de cartão aguardando link', '=COUNTIF(\'Pedidos de cartão\'!I2:I,"⏳ aguardando link")']
  ];
  pn.getRange(2, 1, linhas.length, 1).setValues(linhas.map(l => [l[0]]));
  pn.getRange(2, 2, linhas.length, 1).setFormulas(linhas.map(l => [fml_(l[1])]));
  pn.getRange('B12').setNumberFormat('R$ #,##0.00');
  pn.getRange('A2:A13').setFontWeight('bold');
  pn.setColumnWidth(1, 300);
}

/* Preenche códigos aleatórios para quem estiver sem código e
   gera o link personalizado + mensagem pronta para WhatsApp.
   Rode sempre que adicionar novos convidados. */
function gerarCodigos() {
  const sh = aba_(ABA.convidados);
  const last = sh.getLastRow();
  if (last < 2) return;
  const rng = sh.getRange(2, 1, last - 1, 7);
  const v = rng.getValues();
  const usados = new Set(v.map(r => normCodigo_(r[0])).filter(Boolean));
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I para não confundir
  const base = (URL_DO_SITE || 'COLOQUE_A_URL_DO_SITE/').replace(/\/?$/, '/');

  v.forEach((r, i) => {
    if (!String(r[1]).trim()) return;
    if (!normCodigo_(r[0])) {
      let c; do { c = ''; for (let k = 0; k < 6; k++) c += chars[Math.floor(Math.random() * chars.length)]; } while (usados.has(c));
      usados.add(c); r[0] = c;
    }
    const link = base + 'convite/?convite=' + normCodigo_(r[0]);
    const nomeConv = String(r[1]).trim().replace(/\s*;\s*/g, ' e ');
    const voces = / e |;|,/.test(String(r[1])) ? 'vocês' : 'você';
    r[4] = link;
    r[5] = 'Olá, ' + nomeConv + '! 💍 Juliane e Willian vão se casar em 03/04/2027 e preparamos um convite especial para ' + voces + ' 💌\n\n' +
           'Toque no envelope para abrir: ' + link + '\n\n' +
           'Confirme sua presença até 14/03/2027 (seu código: ' + normCodigo_(r[0]) + ').';
    r[6] = ''; // preenchido pela fórmula abaixo
  });
  rng.setValues(v);
  // Coluna "Respondeu?" com fórmula
  const f = [];
  for (let i = 2; i <= last; i++) f.push([fml_('=IF(A' + i + '="","",IFERROR(INDEX(Respostas!D:D,MATCH(A' + i + ',Respostas!B:B,0)),"⏳ aguardando"))')]);
  sh.getRange(2, 7, last - 1, 1).setFormulas(f);
  SpreadsheetApp.getActive().toast('Códigos, links e mensagens gerados na aba Convidados.', '💍 Pronto', 6);
}

/* Rode para liberar o envio de e-mails (pede a permissão 'Enviar e-mail como você') */
function autorizarEmail() {
  Logger.log('E-mails restantes hoje: ' + MailApp.getRemainingDailyQuota());
}
