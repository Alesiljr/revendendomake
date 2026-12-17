import { NextResponse } from "next/server";
import { adminDb } from "@/lib/supabase/admin-db";
import { chaveDoMuseValida, diaBrasilia, periodo, responderMcp, type Ferramentas } from "@/lib/externo/muse";
import { comportamento, lerEventos, lerLeads, leadsEmNumeros, leadsPorDia, origem, resumo } from "@/lib/externo/muse-site";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/externo/muse/<chave> — conector MCP do Muse (IA da Meta), só consulta.
 * Ver src/lib/externo/muse.ts. Sem login: a credencial é a chave do link.
 */

const hoje = () => diaBrasilia(new Date());

async function eventosDoPeriodo(deArg?: string, ateArg?: string) {
  const { de, ate } = periodo(deArg, ateArg, hoje());
  const { eventos, cortado } = await lerEventos(adminDb(), de, ate);
  return { de, ate, eventos, cabecalho: { periodo: { de, ate, hoje: hoje(), fuso: "America/Sao_Paulo" }, ...(cortado ? { aviso: "período grande demais: parte dos eventos ficou de fora; peça menos dias" } : {}) } };
}

const ferramentas: Ferramentas = {
  async resumo_do_periodo({ de: d, ate: a }) {
    const { de, ate, eventos, cabecalho } = await eventosDoPeriodo(d, a);
    const leads = await lerLeads(adminDb(), de, ate);
    return { ...cabecalho, ...resumo(eventos, leadsPorDia(leads), de, ate) };
  },

  async origem_do_trafego({ de: d, ate: a }) {
    const { eventos, cabecalho } = await eventosDoPeriodo(d, a);
    return { ...cabecalho, ...origem(eventos) };
  },

  async comportamento_no_site({ de: d, ate: a }) {
    const { eventos, cabecalho } = await eventosDoPeriodo(d, a);
    return { ...cabecalho, ...comportamento(eventos) };
  },

  async leads_em_numeros({ de: deArg, ate: ateArg }) {
    const { de, ate } = periodo(deArg, ateArg, hoje(), 30);
    const leads = await lerLeads(adminDb(), de, ate);
    return { periodo: { de, ate, hoje: hoje(), fuso: "America/Sao_Paulo" }, ...leadsEmNumeros(leads, de, ate) };
  },

  async situacao_do_site() {
    const db = adminDb();
    const dia = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const quantos = (tabela: string) => db.from(tabela).select("*", { count: "exact", head: true });
    const n = (r: { count: number | null; error: unknown }) => (r.error ? null : r.count);
    const [ultima, ...contagens] = await Promise.all([
      db.from("page_events").select("created_at").eq("event_type", "pageview").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      quantos("page_events").gte("created_at", dia),
      quantos("page_events").gte("created_at", dia).eq("event_type", "pageview"),
      quantos("products").eq("active", true),
      quantos("posts").eq("status", "published"),
      quantos("testimonials").eq("approved", true),
      quantos("leads"),
    ]);
    const [eventos24h, visitas24h, produtos, posts, depoimentos, leadsTotal] = contagens.map(n);
    return {
      conferido_em: new Date().toISOString(),
      rastreio: {
        ultima_pagina_vista_em: ultima.data?.created_at ?? null,
        eventos_ultimas_24h: eventos24h,
        paginas_vistas_ultimas_24h: visitas24h,
      },
      publicado: { produtos_ativos: produtos, posts_do_blog_publicados: posts, depoimentos_aprovados: depoimentos },
      leads_desde_o_inicio: leadsTotal,
      como_ler: [
        "Se a última página vista for de mais de 1 dia atrás, o rastreio pode ter parado (ou não houve visita): avise o dono.",
        "Produtos, blog e depoimentos em zero = a página mostra o conteúdo fixo dela, não o do painel.",
      ],
    };
  },
};

export async function POST(request: Request, { params }: { params: Promise<{ chave: string }> }) {
  const { chave } = await params;
  if (!chaveDoMuseValida(chave)) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });

  let corpo: unknown;
  try {
    corpo = await request.json();
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, { status: 400 });
  }

  if (Array.isArray(corpo)) {
    const respostas = (await Promise.all(corpo.map((m) => responderMcp(m, ferramentas)))).filter(Boolean);
    return respostas.length ? NextResponse.json(respostas) : new NextResponse(null, { status: 202 });
  }
  const resposta = await responderMcp(corpo as Parameters<typeof responderMcp>[0], ferramentas);
  return resposta ? NextResponse.json(resposta) : new NextResponse(null, { status: 202 });
}

/** Sem canal de avisos (SSE): o protocolo pede 405 aqui. */
export async function GET(_request: Request, { params }: { params: Promise<{ chave: string }> }) {
  const { chave } = await params;
  if (!chaveDoMuseValida(chave)) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
