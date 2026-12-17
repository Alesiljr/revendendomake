import type { SupabaseClient } from "@supabase/supabase-js";
import { COMO_LER, diaBrasilia, limitesDoPeriodo, somaDias } from "@/lib/externo/muse";

/**
 * Contas da porta do Muse sobre o site (16/12/2026). Lê page_events em partes de 1.000 linhas:
 * o Supabase devolve no máximo 1.000 por consulta, e um mês passa disso.
 */

// data-track dos botões que levam ao pagamento (mesma lista do /api/admin/analytics).
export const BOTOES_DO_CHECKOUT = new Set([
  "cta-howitworks-comecar-agora",
  "cta-offer-garantir-minha-vaga",
  "cta-final-quero-ser-revendedora-agora",
  "cta-hero-comecar-agora",
  "cta-sticky-comecar-agora",
]);

const PARTE = 1000;
const MAX_LINHAS = 60000;

export type Evento = {
  session_id: string;
  event_type: string;
  event_name: string | null;
  page_path: string | null;
  referrer: string | null;
  created_at: string;
  geo_state: string | null;
  click_x: number | null;
  click_y: number | null;
  device_type: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  click_id?: string | null;
};

const COLUNAS =
  "id, session_id, event_type, event_name, page_path, referrer, created_at, geo_state, click_x, click_y, device_type, utm_source, utm_medium, utm_campaign, utm_content, click_id";

/** Todos os eventos do período, do mais antigo ao mais novo. */
export async function lerEventos(db: SupabaseClient, de: string, ate: string): Promise<{ eventos: Evento[]; cortado: boolean }> {
  const { desde, ate: fim } = limitesDoPeriodo(de, ate);
  const eventos: Evento[] = [];
  for (let i = 0; i < MAX_LINHAS; i += PARTE) {
    const { data, error } = await db
      .from("page_events")
      .select(COLUNAS)
      .gte("created_at", desde)
      .lte("created_at", fim)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(i, i + PARTE - 1);
    if (error) throw new Error(`banco: ${error.message}`);
    eventos.push(...((data ?? []) as Evento[]));
    if (!data || data.length < PARTE) return { eventos, cortado: false };
  }
  return { eventos, cortado: true };
}

const pct = (parte: number, todo: number) => (todo > 0 ? Math.round((parte / todo) * 1000) / 10 : null);

/** Mesma classificação do painel (/api/admin/analytics). */
export function fonteDoReferrer(ref: string | null): string {
  if (!ref) return "Direto";
  if (/google\./i.test(ref)) return "Google";
  if (/facebook|instagram|fb\.com/i.test(ref)) return "Facebook / Instagram";
  if (/tiktok/i.test(ref)) return "TikTok";
  if (/whatsapp/i.test(ref)) return "WhatsApp";
  if (/youtube/i.test(ref)) return "YouTube";
  if (/twitter|x\.com/i.test(ref)) return "Twitter / X";
  if (/bing\./i.test(ref)) return "Bing";
  if (/pinterest/i.test(ref)) return "Pinterest";
  if (/revendendomake/i.test(ref)) return "Direto";
  return "Outros";
}

const ehWhats = (e: Evento) => e.event_type === "click" && /whats/i.test(e.event_name ?? "");
const ehCheckout = (e: Evento) => e.event_type === "click" && BOTOES_DO_CHECKOUT.has(e.event_name ?? "");

type Sessao = {
  dia: string;
  fonte: string;
  campanha: { campanha: string; fonte: string; meio: string; conteudo: string } | null;
  checkout: boolean;
  whatsapp: boolean;
  estado: string | null;
  aparelho: string | null;
};

/** Uma linha por visitante (sessão), com a origem e o que ele fez. Eventos em ordem de tempo. */
export function sessoes(eventos: Evento[]): Map<string, Sessao> {
  const m = new Map<string, Sessao>();
  for (const e of eventos) {
    let s = m.get(e.session_id);
    if (!s) {
      s = { dia: diaBrasilia(e.created_at), fonte: "", campanha: null, checkout: false, whatsapp: false, estado: null, aparelho: null };
      m.set(e.session_id, s);
    }
    if (e.event_type === "pageview" && !s.fonte) s.fonte = fonteDoReferrer(e.referrer);
    if (!s.campanha && (e.utm_campaign || e.click_id)) {
      s.campanha = {
        campanha: e.utm_campaign ?? "(anúncio sem etiqueta)",
        fonte: e.utm_source ?? "anúncio",
        meio: e.utm_medium ?? "—",
        conteudo: e.utm_content ?? "—",
      };
    }
    if (ehCheckout(e)) s.checkout = true;
    if (ehWhats(e)) s.whatsapp = true;
    if (!s.estado && e.geo_state) s.estado = e.geo_state;
    if (!s.aparelho && e.device_type) s.aparelho = e.device_type;
  }
  for (const s of m.values()) if (!s.fonte) s.fonte = "Direto";
  return m;
}

function diasDoPeriodo(de: string, ate: string): string[] {
  const dias: string[] = [];
  for (let d = de; d <= ate; d = somaDias(d, 1)) dias.push(d);
  return dias;
}

export function resumo(eventos: Evento[], leadsPorDia: Map<string, number>, de: string, ate: string) {
  const ses = sessoes(eventos);
  const linha = (evs: Evento[], s: Sessao[], leads: number) => {
    const visitantes = s.length;
    const checkout = s.filter((x) => x.checkout).length;
    const whats = s.filter((x) => x.whatsapp).length;
    return {
      visitantes,
      paginas_vistas: evs.filter((e) => e.event_type === "pageview").length,
      checkout_pessoas: checkout,
      checkout_cliques: evs.filter(ehCheckout).length,
      taxa_checkout_pct: pct(checkout, visitantes),
      whatsapp_pessoas: whats,
      whatsapp_cliques: evs.filter(ehWhats).length,
      taxa_whatsapp_pct: pct(whats, visitantes),
      formularios_enviados: evs.filter((e) => e.event_type === "form_submit").length,
      leads_novos: leads,
    };
  };
  const totalLeads = [...leadsPorDia.values()].reduce((a, b) => a + b, 0);
  return {
    total: linha(eventos, [...ses.values()], totalLeads),
    por_dia: diasDoPeriodo(de, ate).map((dia) => ({
      data: dia,
      ...linha(
        eventos.filter((e) => diaBrasilia(e.created_at) === dia),
        [...ses.values()].filter((s) => s.dia === dia),
        leadsPorDia.get(dia) ?? 0,
      ),
    })),
    como_ler: COMO_LER,
  };
}

export function origem(eventos: Evento[]) {
  const ses = [...sessoes(eventos).values()];
  const agrupar = <K extends string>(chave: (s: Sessao) => K) => {
    const g = new Map<K, Sessao[]>();
    for (const s of ses) g.set(chave(s), [...(g.get(chave(s)) ?? []), s]);
    return [...g.entries()]
      .map(([k, l]) => {
        const checkout = l.filter((s) => s.checkout).length;
        const whats = l.filter((s) => s.whatsapp).length;
        return {
          k,
          visitantes: l.length,
          parte_dos_visitantes_pct: pct(l.length, ses.length),
          checkout_pessoas: checkout,
          taxa_checkout_pct: pct(checkout, l.length),
          whatsapp_pessoas: whats,
          taxa_whatsapp_pct: pct(whats, l.length),
        };
      })
      .sort((a, b) => b.visitantes - a.visitantes);
  };
  const semCampanha = ses.filter((s) => !s.campanha).length;
  return {
    visitantes: ses.length,
    por_fonte: agrupar((s) => s.fonte).map(({ k, ...r }) => ({ fonte: k, ...r })),
    por_campanha: agrupar((s) =>
      s.campanha ? `${s.campanha.campanha}|${s.campanha.fonte}|${s.campanha.meio}|${s.campanha.conteudo}` : "(sem campanha)|—|—|—",
    ).map(({ k, ...r }) => {
      const [campanha, fonte, meio, conteudo] = k.split("|");
      return { campanha, fonte_utm: fonte, meio_utm: meio, conteudo_utm: conteudo, ...r };
    }),
    ...(ses.length && semCampanha / ses.length > 0.9
      ? { aviso: `${semCampanha} de ${ses.length} visitantes vieram sem etiqueta de anúncio (utm): não dá para separar por anúncio, só por fonte.` }
      : {}),
    como_ler: [
      "fonte = de onde a pessoa chegou (pelo site anterior); 'Direto' inclui link aberto dentro do app do Instagram, que muitas vezes não informa a origem.",
      "campanha = etiqueta utm do link do anúncio; '(anúncio sem etiqueta)' = veio de anúncio (fbclid/gclid) sem utm.",
      ...COMO_LER.slice(1, 2),
    ],
  };
}

const NOMES_DOS_BOTOES: Record<string, string> = {
  "cta-header-quero-comecar": "Topo: Quero começar",
  "cta-solution-quero-essa-oportunidade": "Solução: Quero essa oportunidade",
  "cta-howitworks-comecar-agora": "Como funciona: Começar agora (checkout)",
  "cta-products-quero-revender": "Produtos: Quero revender",
  "cta-offer-garantir-minha-vaga": "Oferta: Garantir minha vaga (checkout)",
  "cta-final-quero-ser-revendedora-agora": "Final: Quero ser revendedora agora (checkout)",
  "whatsapp-fab": "Botão do WhatsApp",
};

export function comportamento(eventos: Evento[]) {
  const ses = [...sessoes(eventos).values()];
  const contar = (lista: string[], top = 10) => {
    const c = new Map<string, number>();
    for (const x of lista) c.set(x, (c.get(x) ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, top);
  };
  const visitantesComPagina = new Set(eventos.filter((e) => e.event_type === "pageview").map((e) => e.session_id)).size;
  const tempos = eventos.filter((e) => e.event_type === "time_on_page" && e.click_x != null).map((e) => Number(e.click_x));
  const comEstado = ses.filter((s) => s.estado);
  const comAparelho = ses.filter((s) => s.aparelho);
  return {
    paginas_mais_vistas: contar(eventos.filter((e) => e.event_type === "pageview").map((e) => e.page_path ?? "/")).map(([pagina, vezes]) => ({ pagina, vezes })),
    botoes_mais_clicados: contar(eventos.filter((e) => e.event_type === "click").map((e) => e.event_name ?? "(sem nome)")).map(([b, cliques]) => ({
      botao: NOMES_DOS_BOTOES[b] ?? b,
      cliques,
    })),
    rolagem: [25, 50, 75, 90, 100].map((marca) => {
      const n = new Set(eventos.filter((e) => e.event_type === "scroll_depth" && Number(e.click_y) >= marca).map((e) => e.session_id)).size;
      return { chegaram_a_pct_da_pagina: marca, visitantes: n, pct_dos_visitantes: pct(n, visitantesComPagina) };
    }),
    tempo_medio_na_pagina_segundos: tempos.length ? Math.round(tempos.reduce((a, b) => a + b, 0) / tempos.length) : null,
    aparelho: contar(comAparelho.map((s) => s.aparelho as string)).map(([a, n]) => ({
      aparelho: ({ mobile: "celular", tablet: "tablet", desktop: "computador" } as Record<string, string>)[a] ?? a,
      visitantes: n,
      pct: pct(n, comAparelho.length),
    })),
    estados: contar(comEstado.map((s) => s.estado as string), 27).map(([uf, n]) => ({ uf, visitantes: n, pct: pct(n, comEstado.length) })),
    visitantes_sem_estado_identificado: ses.length - comEstado.length,
  };
}

type Lead = { created_at: string; status: string | null; state: string | null; source: string | null };

/** Só colunas sem dado pessoal: nome e telefone nem são lidos. */
export async function lerLeads(db: SupabaseClient, de: string, ate: string): Promise<Lead[]> {
  const { desde, ate: fim } = limitesDoPeriodo(de, ate);
  const leads: Lead[] = [];
  for (let i = 0; i < MAX_LINHAS; i += PARTE) {
    const { data, error } = await db
      .from("leads")
      .select("id, created_at, status, state, source")
      .gte("created_at", desde)
      .lte("created_at", fim)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(i, i + PARTE - 1);
    if (error) throw new Error(`banco: ${error.message}`);
    leads.push(...((data ?? []) as Lead[]));
    if (!data || data.length < PARTE) break;
  }
  return leads;
}

export function leadsPorDia(leads: Lead[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of leads) m.set(diaBrasilia(l.created_at), (m.get(diaBrasilia(l.created_at)) ?? 0) + 1);
  return m;
}

export function leadsEmNumeros(leads: Lead[], de: string, ate: string) {
  const contar = (f: (l: Lead) => string) => {
    const c: Record<string, number> = {};
    for (const l of leads) c[f(l)] = (c[f(l)] ?? 0) + 1;
    return c;
  };
  const porDia = leadsPorDia(leads);
  return {
    total: leads.length,
    por_dia: diasDoPeriodo(de, ate).map((data) => ({ data, leads: porDia.get(data) ?? 0 })),
    por_situacao: contar((l) => l.status ?? "novo"),
    por_estado: contar((l) => l.state ?? "(não informado)"),
    por_origem: contar((l) => l.source ?? "(não informada)"),
    como_ler: ["Só números: nome e telefone das pessoas não saem do painel do site."],
  };
}
