import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { KNOWN_CHECKSUMS, prepareDatabase, SCHEMA_VERSION } from "../../scripts/db/migrate";
import { reverterV6 } from "../../scripts/db/reverter-v6";
import { TenantLab } from "../../scripts/tenant-lab/lab";
import { provision } from "../../scripts/provision";
import { verifyPassword } from "../../src/lib/password";

export async function freshDatabase() {
  const parent = resolve("work/operational-tests");
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, "run-"));
  const file = join(directory, "fixture.db");
  await writeFile(file, "", { flag: "wx" });
  const db = new PrismaClient({
    datasources: { db: { url: `file:${file.replaceAll("\\", "/")}` } },
  });
  return {
    db,
    file,
    async close() {
      await db.$disconnect();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("instalação nova e repetida: sem dados ou usuários universais", async () => {
  const fixture = await freshDatabase();
  try {
    assert.equal((await prepareDatabase(fixture.db)).mode, "fresh");
    assert.equal((await prepareDatabase(fixture.db)).mode, "current");
    assert.equal(await fixture.db.usuario.count(), 0);
    assert.equal(await fixture.db.produto.count(), 0);
    const one = await provision(fixture.db, {
      empresaId: "a",
      empresaNome: "Loja A",
      nome: "Dono A",
      email: "a@example.invalid",
      password: "Senha-ficticia-A-123!",
    });
    const two = await provision(fixture.db, {
      empresaId: "b",
      empresaNome: "Loja B",
      nome: "Dono B",
      email: "b@example.invalid",
      password: "Senha-ficticia-B-123!",
    });
    assert.notEqual(one.usuarioId, two.usuarioId);
    assert.equal(await fixture.db.configSistema.count(), 2);
    await assert.rejects(
      provision(fixture.db, {
        empresaId: "b",
        nome: "A",
        email: "a@example.invalid",
        password: "Outra-senha-ficticia!",
      }),
      /outra empresa/,
    );
    const user = await fixture.db.usuario.findUniqueOrThrow({
      where: { email: "a@example.invalid" },
    });
    assert.equal(
      await verifyPassword("Senha-ficticia-A-123!", user.senhaHash),
      true,
    );
  } finally {
    await fixture.close();
  }
});

test("migração operacional exige dono, salva backup e preserva vendas, estoque, datas e IDs", async () => {
  const lab = await TenantLab.create();
  try {
    await lab.seedLegacy();
    const before = await lab.legacySnapshot();
    await assert.rejects(prepareDatabase(lab.db), /explicitamente/);
    assert.deepEqual(await lab.legacySnapshot(), before);
    const result = await prepareDatabase(lab.db, { id: "empresa_a" });
    assert.equal(result.mode, "migrated");
    assert.ok(result.backup);
    const after = await lab.legacySnapshot();
    for (const old of before) {
      const current = after.find((t) => t.table === old.table)!;
      assert.equal(current.rows.length, old.rows.length);
      for (let i = 0; i < old.rows.length; i++)
        for (const key of old.columns) {
          assert.deepEqual(
            (current.rows[i] as Record<string, unknown>)[key],
            (old.rows[i] as Record<string, unknown>)[key],
          );
        }
    }
    assert.equal(
      (
        await lab.db.sequenciaVenda.findUniqueOrThrow({
          where: { empresaId: "empresa_a" },
        })
      ).ultimoNumero,
      1,
    );
    const oldUser = await lab.db.usuario.findUniqueOrThrow({
      where: { id: "usuario_a" },
    });
    assert.equal(oldUser.status, "BLOQUEADO");
    await provision(lab.db, {
      empresaId: "empresa_a",
      nome: "Dono reativado",
      email: oldUser.email,
      password: "Nova-senha-ficticia-123!",
      resetExisting: true,
    });
    assert.equal(
      (await lab.db.usuario.findUniqueOrThrow({ where: { id: oldUser.id } }))
        .status,
      "ATIVO",
    );
    const backup = new PrismaClient({
      datasources: {
        db: { url: `file:${result.backup!.replaceAll("\\", "/")}` },
      },
    });
    try {
      const columns = await backup.$queryRawUnsafe<{ name: string }[]>(
        "PRAGMA table_info(Produto)",
      );
      assert.ok(!columns.some((c) => c.name === "empresaId"));
      assert.equal(
        (
          await backup.$queryRaw<
            { n: bigint }[]
          >`SELECT count(*) AS n FROM Venda`
        )[0].n,
        BigInt(1),
      );
    } finally {
      await backup.$disconnect();
    }
    assert.equal((await prepareDatabase(lab.db)).mode, "current");
  } finally {
    await lab.close();
  }
});

test("origem inconsistente reverte também identidade, empresa e marcador", async () => {
  const lab = await TenantLab.create();
  try {
    await lab.seedLegacy();
    await lab.db.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
    await lab.db
      .$executeRaw`UPDATE ItensVenda SET produtoId = 'ausente' WHERE id = 'item_a'`;
    await lab.db.$executeRawUnsafe("PRAGMA foreign_keys = ON");
    const before = await lab.legacySnapshot();
    await assert.rejects(
      prepareDatabase(lab.db, { id: "empresa_a" }),
      /revertida/,
    );
    assert.deepEqual(await lab.legacySnapshot(), before);
    assert.equal(
      (await lab.db.usuario.findUniqueOrThrow({ where: { id: "usuario_a" } }))
        .status,
      "ATIVO",
    );
    const marker = await lab.db.$queryRaw<
      { name: string }[]
    >`SELECT name FROM sqlite_master WHERE name = '_PdvSchema'`;
    assert.deepEqual(marker, []);
  } finally {
    await lab.close();
  }
});

test("origem operacional sem fundação SaaS recebe empresa explícita sem usuários padrão", async () => {
  const lab = await TenantLab.create();
  try {
    await lab.db.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
    for (const table of [
      "CobrancaLicenca",
      "AuditLog",
      "UsuarioEmpresa",
      "LicencaEmpresa",
      "Plano",
      "Usuario",
      "Empresa",
      "WebhookEvent",
    ])
      await lab.db.$executeRawUnsafe(`DROP TABLE "${table}"`);
    await lab.db.$executeRawUnsafe("PRAGMA foreign_keys = ON");
    await lab.db
      .$executeRaw`INSERT INTO Categoria (id, nome) VALUES ('categoria_antiga','Antiga')`;
    await lab.db
      .$executeRaw`INSERT INTO Produto (id, codigo, nome, precoCusto, precoVenda, estoqueAtual, categoriaId, updatedAt) VALUES ('antigo','001','Produto antigo',5,10,3,'categoria_antiga',${new Date()})`;
    const result = await prepareDatabase(lab.db, {
      id: "importada",
      nome: "Loja antiga",
    });
    assert.equal(result.mode, "migrated");
    const product = await lab.db.produto.findUniqueOrThrow({
      where: { id: "antigo" },
    });
    assert.equal(product.empresaId, "importada");
    assert.equal(product.estoqueAtual, 3);
    assert.equal(await lab.db.usuario.count(), 0);
  } finally {
    await lab.close();
  }
});

test("atualização incremental v2/v3/v4/v5 → v6: backup, dados preservados; marcador desconhecido é recusado", async () => {
  // Marcadores gravados pelas versões publicadas (commits 81260f8, b4df9a7 e 80c666b).
  const checksums: Record<number, string> = {
    2: "23675e4e81c8861b00701e4c6f515f760d1318da5a671a2950bb528242c515b7",
    3: "53e33debe9668bc6f248150d179ca3132e2dcc16d2f99de2995031b80cf96776",
    4: "14485f459180e3d5bb850c3a7a9daceb8f27f28295abd4dcf32a9d64be0f8499",
    5: "8d6bf52aa1e5476dd87728c0a491ef0c122ef13a5675b186904950a5a8be5a56",
  };
  assert.deepEqual(KNOWN_CHECKSUMS, checksums);
  /** Desfaz os artefatos posteriores à versão simulada, como num banco antigo. */
  const simular = async (db: PrismaClient, versao: number, checksum: string) => {
    await reverterV6(db, "file:teste.db");
    if (versao === 5) return;
    for (const tabela of ["SegundoFatorAdmin", "CodigoRecuperacaoAdmin", "NotificacaoEmpresa", "ConfiguracaoPlataforma"])
      await db.$executeRawUnsafe(`DROP TABLE "${tabela}"`);
    await db.$executeRawUnsafe('ALTER TABLE "TokenRedefinicaoSenha" DROP COLUMN "finalidade"');
    if (versao <= 3) {
      await db.$executeRawUnsafe('DROP INDEX "CobrancaLicenca_empresaId_chaveIdempotencia_key"');
      for (const coluna of ["canceladaEm", "chaveIdempotencia", "checkoutUrl", "diasConcedidos", "estornadaEm", "metodo", "pixCopiaECola"])
        await db.$executeRawUnsafe(`ALTER TABLE "CobrancaLicenca" DROP COLUMN "${coluna}"`);
      await db.$executeRawUnsafe('ALTER TABLE "Plano" DROP COLUMN "valorCentavos"');
      await db.$executeRawUnsafe('DROP TABLE "TokenRedefinicaoSenha"');
    }
    if (versao === 2) await db.$executeRawUnsafe('DROP TABLE "SessaoAdmin"');
    await db.$executeRawUnsafe(
      "UPDATE _PdvSchema SET versao = ?, checksum = ? WHERE id = 1",
      versao,
      checksum,
    );
  };
  const tabela = (db: PrismaClient, nome: string) =>
    db.$queryRawUnsafe<{ name: string }[]>(
      "SELECT name FROM sqlite_master WHERE name = ?",
      nome,
    );
  for (const versao of [2, 3, 4, 5]) {
    const fixture = await freshDatabase();
    try {
      await prepareDatabase(fixture.db);
      await provision(fixture.db, {
        empresaId: "a",
        empresaNome: "Loja A",
        nome: "Dono A",
        email: "a@example.invalid",
        password: "Senha-ficticia-A-123!",
      });
      await simular(fixture.db, versao, checksums[versao]);
      const result = await prepareDatabase(fixture.db);
      assert.equal(result.mode, "upgraded");
      assert.ok(result.backup);
      const backup = new PrismaClient({
        datasources: { db: { url: `file:${result.backup!.replaceAll("\\", "/")}` } },
      });
      try {
        assert.deepEqual(await tabela(backup, "EnvioNotificacao"), []);
        if (versao <= 4) assert.deepEqual(await tabela(backup, "NotificacaoEmpresa"), []);
        if (versao <= 3) assert.deepEqual(await tabela(backup, "TokenRedefinicaoSenha"), []);
        assert.equal(
          (await backup.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM Usuario`)[0].n,
          BigInt(1),
        );
      } finally {
        await backup.$disconnect();
      }
      assert.equal(await fixture.db.sessaoAdmin.count(), 0);
      assert.equal(await fixture.db.tokenRedefinicaoSenha.count(), 0);
      assert.equal(await fixture.db.notificacaoEmpresa.count(), 0);
      assert.equal(await fixture.db.segundoFatorAdmin.count(), 0);
      assert.equal(await fixture.db.configuracaoPlataforma.count(), 0);
      assert.equal((await fixture.db.plano.findMany()).length, 0);
      assert.equal(await fixture.db.usuario.count(), 1);
      assert.equal(
        (await fixture.db.$queryRaw<{ versao: number }[]>`SELECT versao FROM _PdvSchema`)[0].versao,
        SCHEMA_VERSION,
      );
      assert.equal((await prepareDatabase(fixture.db)).mode, "current");
    } finally {
      await fixture.close();
    }
  }
  const other = await freshDatabase();
  try {
    await prepareDatabase(other.db);
    await simular(other.db, 4, "checksum-de-outra-versao");
    await assert.rejects(prepareDatabase(other.db), /não corresponde/);
    assert.deepEqual(await tabela(other.db, "NotificacaoEmpresa"), []);
  } finally {
    await other.close();
  }
});
