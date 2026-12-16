"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/contexts/toast-context";
import {
  adminApi,
  botaoPrimario,
  campo,
  cartao,
  formatarDataHora,
  rotulo,
} from "@/components/admin/admin-api";

type Configuracao = {
  avisoDias: number;
  toleranciaDias: number;
  exigirLicenca: boolean;
  origem: "painel" | "ambiente";
  atualizadoEm: string | null;
  ambiente: { avisoDias: number; toleranciaDias: number };
  maximoDias: number;
};

/** Regras de cobrança: quando avisar antes do vencimento e quanto tolerar depois. */
export default function RegrasCobrancaPage() {
  const toast = useToast();
  const client = useQueryClient();
  const consulta = useQuery({
    queryKey: ["admin", "configuracoes"],
    queryFn: () => adminApi<Configuracao>("/api/admin/configuracoes"),
  });
  const [form, setForm] = useState<{ avisoDias: string; toleranciaDias: string } | null>(null);
  useEffect(() => {
    if (consulta.data && form === null)
      setForm({
        avisoDias: String(consulta.data.avisoDias),
        toleranciaDias: String(consulta.data.toleranciaDias),
      });
  }, [consulta.data, form]);
  const salvar = useMutation({
    mutationFn: (dados: { avisoDias: number; toleranciaDias: number }) =>
      adminApi<Configuracao>("/api/admin/configuracoes", { method: "PUT", body: JSON.stringify(dados) }),
    onSuccess: (dados) => {
      client.setQueryData(["admin", "configuracoes"], dados);
      void client.invalidateQueries({ queryKey: ["admin", "empresas"] });
      toast.push("success", "Regras de cobrança salvas. Valem para todas as empresas.");
    },
    onError: (e: Error) => toast.push("error", e.message),
  });

  const dados = consulta.data;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Regras de cobrança</h1>
        <p className="text-sm text-zinc-500">Valem para todas as empresas a partir de agora, inclusive licenças já emitidas.</p>
      </header>
      {consulta.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-100">
          <span>{(consulta.error as Error).message}</span>
          <button type="button" onClick={() => void consulta.refetch()} className="underline">Tentar de novo</button>
        </div>
      ) : null}
      {!dados || !form ? (
        !consulta.isError ? <p className="text-sm text-zinc-500" role="status">Carregando...</p> : null
      ) : (
        <form
          className={`${cartao} space-y-5`}
          onSubmit={(e) => {
            e.preventDefault();
            salvar.mutate({ avisoDias: Number(form.avisoDias), toleranciaDias: Number(form.toleranciaDias) });
          }}
        >
          <div>
            <label htmlFor="aviso-dias" className={rotulo}>Avisar quantos dias antes do vencimento</label>
            <input
              id="aviso-dias"
              type="number"
              inputMode="numeric"
              min={0}
              max={dados.maximoDias}
              step={1}
              required
              value={form.avisoDias}
              onChange={(e) => setForm({ ...form, avisoDias: e.target.value })}
              className={campo}
              aria-describedby="aviso-ajuda"
            />
            <p id="aviso-ajuda" className="mt-1 text-xs text-zinc-500">
              O lojista recebe um aviso nesse dia, outro no dia do vencimento e outro depois do atraso. 0 desliga o aviso antecipado.
            </p>
          </div>
          <div>
            <label htmlFor="tolerancia-dias" className={rotulo}>Tolerância depois do vencimento (dias)</label>
            <input
              id="tolerancia-dias"
              type="number"
              inputMode="numeric"
              min={0}
              max={dados.maximoDias}
              step={1}
              required
              value={form.toleranciaDias}
              onChange={(e) => setForm({ ...form, toleranciaDias: e.target.value })}
              className={campo}
              aria-describedby="tolerancia-ajuda"
            />
            <p id="tolerancia-ajuda" className="mt-1 text-xs text-zinc-500">
              Durante a tolerância a loja continua vendendo; depois, novas vendas ficam bloqueadas até o pagamento.
            </p>
          </div>
          <dl className="grid gap-1 text-xs text-zinc-500 sm:grid-cols-2">
            <div>
              <dt className="inline">Origem atual: </dt>
              <dd className="inline">{dados.origem === "painel" ? "definida neste painel" : "variáveis de ambiente"}</dd>
            </div>
            <div>
              <dt className="inline">Última alteração: </dt>
              <dd className="inline">{formatarDataHora(dados.atualizadoEm)}</dd>
            </div>
            <div>
              <dt className="inline">Padrão do ambiente: </dt>
              <dd className="inline">aviso {dados.ambiente.avisoDias} dia(s), tolerância {dados.ambiente.toleranciaDias} dia(s)</dd>
            </div>
            <div>
              <dt className="inline">Licença obrigatória: </dt>
              <dd className="inline">{dados.exigirLicenca ? "sim" : "não"} (PDV_LICENCA_OBRIGATORIA)</dd>
            </div>
          </dl>
          <div className="flex justify-end">
            <button type="submit" disabled={salvar.isPending} className={botaoPrimario}>
              {salvar.isPending ? "Salvando..." : "Salvar regras"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
