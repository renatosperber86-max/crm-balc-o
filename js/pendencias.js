/* Pendências: o que ficou para trás nas vendas (orçamento parado, lembrete atrasado,
   pagamento pendente, negócio parado). Aparece no Painel e no topo da conversa.
   Cada pessoa só vê as próprias (as regras do banco cuidam disso). */
import { S, q, hoje, brl } from './core.js';

const ISO = (ms) => new Date(Date.now() - ms).toISOString();
const HORA = 3600e3, DIA = 864e5;

// pessoa: só dessa pessoa; cliente: só desse cliente (no chat mostra tudo do cliente, sem esperar o prazo)
export async function buscarPendencias({ pessoa = null, cliente = null } = {}) {
  if (!S.empresaId) return [];
  const f = (x) => { x = x.eq('empresa_id', S.empresaId); if (pessoa) x = x.eq('responsavel_id', pessoa); if (cliente) x = x.eq('cliente_id', cliente); return x; };
  const ok = (p) => p.catch(() => []);
  const [rasc, envi, lem, ped, neg] = await Promise.all([
    ok(q(f(S.sb.from('orcamentos').select('*')).eq('status', 'rascunho').lt('criado_em', cliente ? ISO(0) : ISO(HORA)).order('criado_em').limit(20))),
    ok(q(f(S.sb.from('orcamentos').select('id,numero,total,cliente_id,responsavel_id,atualizado_em')).eq('status', 'enviado').lt('atualizado_em', ISO(2 * DIA)).order('atualizado_em').limit(20))),
    ok(q(f(S.sb.from('tarefas').select('id,titulo,data,hora,cliente_id,responsavel_id')).eq('feita', false).lt('data', hoje()).order('data').limit(20))),
    ok(q(f(S.sb.from('pedidos').select('id,numero,total,cliente_id,responsavel_id,criado_em')).eq('pagamento_status', 'pendente').not('status', 'in', '(cancelado,pago)').lt('criado_em', ISO(2 * DIA)).order('criado_em').limit(20))),
    cliente ? [] : ok(q(f(S.sb.from('negocios').select('id,titulo,valor,cliente_id,responsavel_id,atualizado_em')).not('etapa', 'in', '(ganho,perdido)').lt('atualizado_em', ISO(7 * DIA)).order('atualizado_em').limit(20))),
  ]);
  const ids = [...new Set([...rasc, ...envi, ...lem, ...ped, ...neg].map((x) => x.cliente_id).filter(Boolean))];
  const nomes = new Map(ids.length ? (await ok(q(S.sb.from('clientes').select('id,nome').in('id', ids)))).map((c) => [c.id, c.nome]) : []);
  const de = (x) => (x.cliente_id && !cliente ? ' · ' + (nomes.get(x.cliente_id) || 'cliente') : '');
  return [
    ...rasc.map((o) => ({ tipo: 'orcamento', grave: true, texto: `Orçamento ${o.numero} (${brl(o.total)}) ainda em rascunho: o cliente não recebeu${de(o)}`, href: '#/orcamentos', dono: o.responsavel_id, orc: o })),
    ...lem.map((t) => ({ tipo: 'lembrete', grave: true, texto: `Lembrete atrasado: ${t.titulo}${de(t)}`, href: '#/lembretes', dono: t.responsavel_id })),
    ...ped.map((p) => ({ tipo: 'pedido', texto: `Pedido ${p.numero} (${brl(p.total)}) com pagamento pendente há mais de 2 dias${de(p)}`, href: '#/pedidos', dono: p.responsavel_id })),
    ...envi.map((o) => ({ tipo: 'orcamento', texto: `Orçamento ${o.numero} enviado há mais de 2 dias, sem resposta: vale chamar o cliente${de(o)}`, href: '#/orcamentos', dono: o.responsavel_id })),
    ...neg.map((n) => ({ tipo: 'negocio', texto: `Negócio parado há mais de 7 dias: ${n.titulo}${de(n)}`, href: '#/funil', dono: n.responsavel_id })),
  ];
}
