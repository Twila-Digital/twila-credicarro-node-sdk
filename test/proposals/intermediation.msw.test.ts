import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ActionOwner,
  CredicarroApiError,
  CredicarroBusinessRuleError,
  DepositAccountType,
  PendingActionKind,
  ProposalParticipant,
  ProposalStep,
  SellerDecision,
  SellerPersonType,
  getPendingActions,
} from '../../src';
import { BASE_URL, UUID, V2_PROPOSAL_WIRE, newClient, problem, stubToken } from '../support';

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

interface Captured {
  body?: unknown;
  idempotencyKey?: string | null;
  calls: number;
}

function capture(path: string, status: number): Captured {
  const captured: Captured = { calls: 0 };
  server.use(
    http.post(`${BASE_URL}/v2/proposal/${UUID}/${path}`, async ({ request }) => {
      captured.calls += 1;
      captured.body = await request.json();
      captured.idempotencyKey = request.headers.get('Idempotency-Key');
      return new HttpResponse(null, { status });
    }),
  );
  return captured;
}

const SELLER_WIRE = {
  cpf: '98765432100',
  enum_biometria: 1,
  biometria: 'SESSAO_CRIADA',
  status_ativo: {
    enum_etapa: 13,
    etapa: 'ACEITE_VENDEDOR',
    enum_situacao: 2,
    situacao: 'AGUARDANDO_CLIENTE',
    enum_responsavel_acao: 1,
    responsavel_acao: 'CLIENTE',
  },
  etapas_concluidas: [],
  documentos: [{ enum_tipo: 5, tipo: 'COMPROVANTE_RESIDENCIA', enum_status: 5, status: 'PENDENTE' }],
  tipo_pessoa: 'FISICA',
  decisao: 'INFORMADO',
  link_biometria: 'https://onboarding.exemplo.com/sessao/def456',
};

describe('ProposalsClient — vendedor da intermediação (MSW)', () => {
  it('requestSellerNotification posts tipo_pessoa, email and celular and accepts 202 without a key', async () => {
    stubToken(server);
    const captured = capture('seller/notification', 202);

    await newClient().proposals.requestSellerNotification(UUID, {
      personType: SellerPersonType.Company,
      email: 'vendedor@exemplo.com',
      phoneNumber: '+55 (11) 99999-9999',
    });

    expect(captured.body).toEqual({ tipo_pessoa: 'JURIDICA', email: 'vendedor@exemplo.com', celular: '+55 (11) 99999-9999' });
    expect(captured.idempotencyKey).toBeNull();
  });

  it('sendSeller posts the individual seller with cpf and accepts 201', async () => {
    stubToken(server);
    const captured = capture('seller', 201);

    await newClient().proposals.sendSeller(UUID, {
      personType: SellerPersonType.Individual,
      name: 'Maria da Silva',
      cpf: '98765432100',
      email: 'vendedor@exemplo.com',
      phoneNumber: '+55 (11) 99999-9999',
    });

    expect(captured.body).toEqual({
      tipo_pessoa: 'FISICA',
      nome: 'Maria da Silva',
      cpf: '98765432100',
      email: 'vendedor@exemplo.com',
      celular: '+55 (11) 99999-9999',
    });
    expect(captured.idempotencyKey).toBeNull();
  });

  it('sendSeller posts the company seller with cnpj', async () => {
    stubToken(server);
    const captured = capture('seller', 201);

    await newClient().proposals.sendSeller(UUID, {
      personType: SellerPersonType.Company,
      name: 'Loja Exemplo LTDA',
      cnpj: '11222333000181',
      email: 'contato@exemplo.com',
      phoneNumber: '+55 (11) 99999-9999',
    });

    expect(captured.body).toMatchObject({ tipo_pessoa: 'JURIDICA', nome: 'Loja Exemplo LTDA', cnpj: '11222333000181' });
    expect(captured.body).not.toHaveProperty('cpf');
  });

  it('sendSeller validates the person type and the required document before any request', async () => {
    const client = newClient();
    const base = { name: 'X', email: 'x@exemplo.com', phoneNumber: '+55 (11) 99999-9999' };

    await expect(client.proposals.sendSeller(UUID, { ...base, personType: SellerPersonType.Unknown })).rejects.toThrow(RangeError);
    await expect(client.proposals.sendSeller(UUID, { ...base, personType: SellerPersonType.Individual })).rejects.toThrow(/cpf/);
    await expect(client.proposals.sendSeller(UUID, { ...base, personType: SellerPersonType.Company, cpf: '98765432100' })).rejects.toThrow(/cnpj/);
    await expect(
      client.proposals.requestSellerNotification(UUID, { personType: 7 as SellerPersonType, email: 'x', phoneNumber: 'y' }),
    ).rejects.toThrow(RangeError);
  });

  it.each([
    [SellerDecision.Accepted, 'ACEITO'],
    [SellerDecision.Rejected, 'RECUSADO'],
  ])('sendSellerDecision posts decisao %s', async (decision, wire) => {
    stubToken(server);
    const captured = capture('seller/decision', 204);

    await newClient().proposals.sendSellerDecision(UUID, decision);

    expect(captured.body).toEqual({ decisao: wire });
  });

  it('sendSellerDecision rejects Informed and Unknown', async () => {
    const client = newClient();

    await expect(client.proposals.sendSellerDecision(UUID, SellerDecision.Informed)).rejects.toThrow(RangeError);
    await expect(client.proposals.sendSellerDecision(UUID, SellerDecision.Unknown)).rejects.toThrow(RangeError);
  });

  it('sendSellerDepositAccount posts documentoTitular and the account', async () => {
    stubToken(server);
    const captured = capture('seller/deposit-account', 204);

    await newClient().proposals.sendSellerDepositAccount(UUID, {
      holderDocument: '11.222.333/0001-81',
      bankCode: '001',
      branch: '1234',
      branchDigit: '5',
      accountNumber: '123456',
      accountDigit: '7',
      accountType: DepositAccountType.Payment,
    });

    expect(captured.body).toEqual({
      documentoTitular: '11.222.333/0001-81',
      codigoBanco: '001',
      agencia: '1234',
      digitoAgencia: '5',
      conta: '123456',
      digitoConta: '7',
      tipoConta: 'PAGAMENTO',
    });
  });

  it('sendSellerDepositAccount rejects an unknown account type', async () => {
    await expect(
      newClient().proposals.sendSellerDepositAccount(UUID, {
        holderDocument: '98765432100',
        bankCode: '001',
        branch: '1234',
        branchDigit: '5',
        accountNumber: '123456',
        accountDigit: '7',
        accountType: DepositAccountType.Unknown,
      }),
    ).rejects.toThrow(RangeError);
  });

  it('sendSellerDepositAccount is retried (replacement semantics) and sendSeller is not', async () => {
    stubToken(server);
    let depositCalls = 0;
    let sellerCalls = 0;

    server.use(
      http.post(`${BASE_URL}/v2/proposal/${UUID}/seller/deposit-account`, () => {
        depositCalls += 1;
        return depositCalls === 1 ? new HttpResponse(null, { status: 503 }) : new HttpResponse(null, { status: 204 });
      }),
      http.post(`${BASE_URL}/v2/proposal/${UUID}/seller`, () => {
        sellerCalls += 1;
        return new HttpResponse(null, { status: 503 });
      }),
    );

    const client = newClient();
    await client.proposals.sendSellerDepositAccount(UUID, {
      holderDocument: '98765432100',
      bankCode: '001',
      branch: '1234',
      branchDigit: '5',
      accountNumber: '123456',
      accountDigit: '7',
      accountType: DepositAccountType.Checking,
    });
    const error = await client.proposals
      .sendSeller(UUID, { personType: SellerPersonType.Individual, name: 'M', cpf: '98765432100', email: 'e', phoneNumber: 'p' })
      .catch((e: unknown) => e);

    expect(depositCalls).toBe(2);
    expect(sellerCalls).toBe(1);
    expect(error).toBeInstanceOf(CredicarroApiError);
  });

  it('sendSellerCompany posts the company data and formats a Date as AAAA-MM-DD', async () => {
    stubToken(server);
    const captured = capture('seller/company', 204);

    await newClient().proposals.sendSellerCompany(UUID, {
      legalName: 'Loja Exemplo LTDA',
      tradeName: 'Loja Exemplo',
      cnpj: '11222333000181',
      email: 'contato@exemplo.com',
      phoneNumber: '+55 (11) 99999-9999',
      openingDate: new Date(Date.UTC(2020, 0, 1)),
    });

    expect(captured.body).toEqual({
      razao_social: 'Loja Exemplo LTDA',
      nome_fantasia: 'Loja Exemplo',
      cnpj: '11222333000181',
      email: 'contato@exemplo.com',
      telefone: '+55 (11) 99999-9999',
      data_abertura: '2020-01-01',
    });
  });

  it('sendSellerCompany rejects an invalid Date', async () => {
    await expect(
      newClient().proposals.sendSellerCompany(UUID, {
        legalName: 'L',
        tradeName: 'T',
        cnpj: '11222333000181',
        email: 'e',
        phoneNumber: 'p',
        openingDate: new Date('x'),
      }),
    ).rejects.toThrow(RangeError);
  });

  it('surfaces 422 Seller.Integration.* as a business rule error', async () => {
    stubToken(server);
    server.use(
      http.post(`${BASE_URL}/v2/proposal/${UUID}/seller/decision`, () =>
        problem(422, 'Seller.Integration.DecisionOnlySelfManaged', 'Regra de negócio não atendida'),
      ),
    );

    const error = await newClient()
      .proposals.sendSellerDecision(UUID, SellerDecision.Accepted)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CredicarroBusinessRuleError);
    expect((error as CredicarroBusinessRuleError).errorCode).toBe('Seller.Integration.DecisionOnlySelfManaged');
  });

  it('get maps intermediacao and the individual seller (decision, biometry link, steps)', async () => {
    stubToken(server);
    server.use(
      http.get(`${BASE_URL}/v2/proposal/${UUID}`, () =>
        HttpResponse.json({ ...V2_PROPOSAL_WIRE, tipo: 'Financing', intermediacao: true, vendedor: SELLER_WIRE }),
      ),
    );

    const proposal = await newClient().proposals.get(UUID);

    expect(proposal.intermediation).toBe(true);
    expect(proposal.seller).toMatchObject({
      document: '98765432100',
      personType: SellerPersonType.Individual,
      personTypeName: 'FISICA',
      decision: SellerDecision.Informed,
      decisionName: 'INFORMADO',
      biometryLink: 'https://onboarding.exemplo.com/sessao/def456',
      activeStep: { step: ProposalStep.SellerAcceptance, stepName: 'ACEITE_VENDEDOR', actionOwner: ActionOwner.Customer },
    });
    expect(proposal.seller?.cnpj).toBeUndefined();
    expect(proposal.seller?.company).toBeUndefined();
    expect(getPendingActions(proposal).map((action) => [action.participant, action.kind])).toContainEqual([
      ProposalParticipant.Seller,
      PendingActionKind.SendSellerDecision,
    ]);
  });

  it('get maps the company seller (cnpj as document, decision date and company)', async () => {
    stubToken(server);
    server.use(
      http.get(`${BASE_URL}/v2/proposal/${UUID}`, () =>
        HttpResponse.json({
          ...V2_PROPOSAL_WIRE,
          intermediacao: true,
          vendedor: {
            status_ativo: {
              enum_etapa: 14,
              etapa: 'DADOS_EMPRESA',
              enum_situacao: 1,
              situacao: 'AGUARDANDO_ENVIO',
              enum_responsavel_acao: 2,
              responsavel_acao: 'INTEGRADOR',
            },
            etapas_concluidas: [{ enum_etapa: 13, etapa: 'ACEITE_VENDEDOR', data: '2026-10-12T15:10:00-03:00' }],
            documentos: [],
            tipo_pessoa: 'JURIDICA',
            cnpj: '11222333000181',
            decisao: 'ACEITO',
            data_decisao: '2026-10-12T15:10:00-03:00',
            empresa: { razao_social: 'Loja Exemplo LTDA', nome_fantasia: 'Loja Exemplo', cnpj: '11222333000181', data_abertura: '2020-01-01' },
          },
        }),
      ),
    );

    const proposal = await newClient().proposals.get(UUID);

    expect(proposal.seller).toMatchObject({
      document: '11222333000181',
      cnpj: '11222333000181',
      personType: SellerPersonType.Company,
      decision: SellerDecision.Accepted,
      decisionDate: '2026-10-12T15:10:00-03:00',
      company: { legalName: 'Loja Exemplo LTDA', tradeName: 'Loja Exemplo', cnpj: '11222333000181', openingDate: '2020-01-01' },
      activeStep: { step: ProposalStep.CompanyDetails },
      completedSteps: [{ step: ProposalStep.SellerAcceptance, stepRaw: 13 }],
    });
    expect(proposal.seller?.biometry).toBeUndefined();
  });

  it('get keeps unknown seller values as Unknown and defaults intermediation to false', async () => {
    stubToken(server);
    server.use(
      http.get(`${BASE_URL}/v2/proposal/${UUID}`, () =>
        HttpResponse.json({ ...V2_PROPOSAL_WIRE, vendedor: { ...SELLER_WIRE, tipo_pessoa: 'OUTRO', decisao: 'NOVA' } }),
      ),
    );

    const proposal = await newClient().proposals.get(UUID);

    expect(proposal.intermediation).toBe(false);
    expect(proposal.seller).toMatchObject({
      personType: SellerPersonType.Unknown,
      personTypeName: 'OUTRO',
      decision: SellerDecision.Unknown,
      decisionName: 'NOVA',
    });
  });
});
