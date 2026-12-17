import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Porta do Muse (IA da Meta) — pedido do dono, 16/12/2026: o Muse dele (o dos projetos, onde já
 * está o MLO) lê os números do Revendendo Make. O Muse fala MCP (conector personalizado por link):
 * este arquivo é a parte que não depende do banco (chave, textos e as mensagens do protocolo).
 * Mesmo modelo da porta do MLO (mercadolivre-optimizer/src/lib/externo/muse.ts).
 *
 * SÓ CONSULTA: nada aqui grava no banco. Leads saem só em números: nome e WhatsApp nunca saem.
 *
 * A chave vai no próprio link (/api/externo/muse/<chave>); aqui fica só a impressão digital
 * (SHA-256), que não volta a ser a chave. O link está em ~/muse/link-revendendomake.txt no Mac.
 * Cortar o acesso = trocar MUSE_CHAVE_SHA256 e publicar (o link antigo para de valer).
 */
export const MUSE_CHAVE_SHA256 = "e4b5af86f380c446cb33e3f22cb951441b5280584e88f489b6595d5faf4c02c5";

export const MAX_DIAS_MUSE = 31;

export function chaveDoMuseValida(chave: string | null | undefined, hashGuardado = MUSE_CHAVE_SHA256): boolean {
  if (!chave || chave.length < 32 || !/^[0-9a-f]{64}$/.test(hashGuardado)) return false;
  const recebido = createHash("sha256").update(chave, "utf8").digest();
  return timingSafeEqual(recebido, Buffer.from(hashGuardado, "hex"));
}

/* ------------------------------------------------------------------ */
/*  Datas (Brasília, sem horário de verão desde 2019: sempre -03:00)   */
/* ------------------------------------------------------------------ */

const DIA = /^\d{4}-\d{2}-\d{2}$/;

export const diaBrasilia = (iso: string | Date) =>
  new Date(new Date(iso).getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const somaDias = (dia: string, n: number) =>
  new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Período pedido pelo Muse → [de, ate] válidos, ou erro em português. */
export function periodo(deArg: string | undefined, ateArg: string | undefined, hoje: string, padraoDias = 7): { de: string; ate: string } {
  const ate = ateArg || (deArg && deArg > hoje ? deArg : hoje);
  const de = deArg || somaDias(ate, -(padraoDias - 1));
  if (!DIA.test(de) || !DIA.test(ate) || Number.isNaN(Date.parse(de)) || Number.isNaN(Date.parse(ate))) {
    throw new Error("datas no formato AAAA-MM-DD");
  }
  if (de > ate) throw new Error("'de' depois de 'ate'");
  if (ate > hoje) throw new Error(`'ate' no futuro (hoje é ${hoje})`);
  const dias = (Date.parse(ate) - Date.parse(de)) / 86400000 + 1;
  if (dias > MAX_DIAS_MUSE) throw new Error(`no máximo ${MAX_DIAS_MUSE} dias por consulta`);
  return { de, ate };
}

/** Início do dia `de` e fim do dia `ate` em Brasília, como instantes ISO. */
export const limitesDoPeriodo = (de: string, ate: string) => ({
  desde: new Date(`${de}T00:00:00.000-03:00`).toISOString(),
  ate: new Date(`${ate}T23:59:59.999-03:00`).toISOString(),
});

/* ------------------------------------------------------------------ */
/*  O que o Muse lê                                                    */
/* ------------------------------------------------------------------ */

export const COMO_LER = [
  "visitantes = pessoas diferentes (uma por aba do navegador; a mesma pessoa em outro dia ou aparelho conta de novo).",
  "checkout = cliques nos botões que levam ao pagamento na PerfectPay. É intenção de comprar, NÃO venda: as vendas só aparecem no painel da PerfectPay, que este conector não lê.",
  "whatsapp = cliques no botão do WhatsApp do site.",
  "Dias no fuso de Brasília. O dia de hoje ainda está em andamento.",
];

export const INSTRUCOES = [
  "Dados do site Revendendo Make (www.revendendomake.shop), página de captação de revendedoras de maquiagem do dono e do sócio.",
  "Só consulta: este conector não muda nada no site.",
  "Para um relatório: resumo_do_periodo (compare com o período anterior do mesmo tamanho) e origem_do_trafego. Para entender o comportamento na página (o que leem, até onde rolam, em que clicam, de que estado e aparelho): comportamento_no_site. Cadastros do formulário: leads_em_numeros (só números; nunca peça nome nem telefone). Para saber se o rastreio está funcionando e o que está publicado: situacao_do_site.",
  "checkout é clique para pagar, não venda. Não chame de venda nem calcule faturamento com ele.",
  "Para saber qual anúncio traz resultado, os anúncios precisam ter etiqueta utm no link; sem etiqueta a visita aparece só pela fonte (Instagram, Google, direto). Se quase tudo vier '(sem campanha)', diga isso ao dono em uma frase.",
  "O site tem pouco tráfego: com poucos visitantes, evite conclusões fortes a partir de diferenças pequenas.",
].join(" ");

const PERIODO = {
  type: "object",
  properties: {
    de: { type: "string", description: "Primeiro dia, AAAA-MM-DD (padrão: 7 dias atrás)" },
    ate: { type: "string", description: "Último dia, AAAA-MM-DD (padrão: hoje)" },
  },
  additionalProperties: false,
} as const;

export const FERRAMENTAS = [
  {
    name: "resumo_do_periodo",
    title: "Resumo do período",
    description:
      "Totais e dia a dia do site: visitantes, páginas vistas, cliques para o checkout (pessoas e cliques), cliques no WhatsApp, formulários enviados e leads novos, com as taxas (checkout e WhatsApp por visitante). Sem datas = últimos 7 dias até hoje. Até 31 dias.",
    inputSchema: PERIODO,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "origem_do_trafego",
    title: "De onde vêm os visitantes",
    description:
      "Por fonte (Instagram/Facebook, Google, TikTok, WhatsApp, direto…) e por campanha de anúncio (etiquetas utm): visitantes, pessoas que foram ao checkout, cliques no WhatsApp e as taxas de cada uma. Mostra qual origem traz quem clica para pagar. Sem datas = últimos 7 dias. Até 31 dias.",
    inputSchema: PERIODO,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "comportamento_no_site",
    title: "Comportamento na página",
    description:
      "Páginas mais vistas, botões mais clicados, até onde as pessoas rolam a página (25/50/75/90/100%), tempo médio na página, aparelho (celular, tablet, computador) e estados de onde acessam. Sem datas = últimos 7 dias. Até 31 dias.",
    inputSchema: PERIODO,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "leads_em_numeros",
    title: "Leads (só números)",
    description:
      "Cadastros do formulário do site no período: total, por dia, por situação (novo, contatado, convertido, descartado), por estado e por origem. Sem nome nem telefone. Sem datas = últimos 30 dias.",
    inputSchema: PERIODO,
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "situacao_do_site",
    title: "Situação do site",
    description:
      "Se o rastreio de visitas está funcionando (última visita registrada e quantas nas últimas 24 h) e o que está publicado: produtos ativos, posts do blog publicados e depoimentos aprovados.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
] as const;

type Periodo = { de?: string; ate?: string };
export type Ferramentas = {
  resumo_do_periodo: (args: Periodo) => Promise<unknown>;
  origem_do_trafego: (args: Periodo) => Promise<unknown>;
  comportamento_no_site: (args: Periodo) => Promise<unknown>;
  leads_em_numeros: (args: Periodo) => Promise<unknown>;
  situacao_do_site: () => Promise<unknown>;
};

/* ------------------------------------------------------------------ */
/*  Protocolo (MCP por HTTP, respostas em JSON)                        */
/* ------------------------------------------------------------------ */

type Mensagem = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const VERSOES = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const COM_PERIODO = ["resumo_do_periodo", "origem_do_trafego", "comportamento_no_site", "leads_em_numeros"] as const;

const ok = (id: Mensagem["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const falha = (id: Mensagem["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

/** Responde UMA mensagem JSON-RPC. null = notificação (sem resposta). */
export async function responderMcp(m: Mensagem, ferramentas: Ferramentas): Promise<object | null> {
  if (!m || typeof m !== "object" || typeof m.method !== "string") return falha(m?.id, -32600, "Pedido inválido");
  if (m.id === undefined || m.id === null) return null;

  switch (m.method) {
    case "initialize": {
      const pedida = String(m.params?.protocolVersion ?? "");
      return ok(m.id, {
        protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "revendendo-make", title: "Revendendo Make — site", version: "1.0.0" },
        instructions: INSTRUCOES,
      });
    }
    case "ping":
      return ok(m.id, {});
    case "tools/list":
      return ok(m.id, { tools: FERRAMENTAS });
    case "tools/call": {
      const nome = String(m.params?.name ?? "");
      const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        let dados: unknown;
        if ((COM_PERIODO as readonly string[]).includes(nome)) {
          dados = await ferramentas[nome as (typeof COM_PERIODO)[number]]({
            de: typeof args.de === "string" ? args.de : undefined,
            ate: typeof args.ate === "string" ? args.ate : undefined,
          });
        } else if (nome === "situacao_do_site") {
          dados = await ferramentas.situacao_do_site();
        } else {
          return falha(m.id, -32602, `Ferramenta desconhecida: ${nome}`);
        }
        return ok(m.id, { content: [{ type: "text", text: JSON.stringify(dados) }], structuredContent: dados, isError: false });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "erro desconhecido";
        return ok(m.id, { content: [{ type: "text", text: `Não consegui ler agora: ${msg}` }], isError: true });
      }
    }
    default:
      return falha(m.id, -32601, `Método não suportado: ${m.method}`);
  }
}
