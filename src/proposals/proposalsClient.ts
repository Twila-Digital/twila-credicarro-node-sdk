import { ApiRequestExecutor } from '../internal/http/apiRequestExecutor';
import { buildListPath, pagedToPublic } from '../internal/http/pagination';
import type { PagedResultWire } from '../internal/generated/paged';
import type { ProposalDetailsWire, ProposalIdResponseWire, ProposalSummaryWire } from '../internal/generated/proposal';
import {
  createProposalRequestToWire,
  depositAccountToWire,
  documentUploadToWire,
  proposalDetailsToPublic,
  proposalSummaryToPublic,
  sellerCompanyToWire,
  sellerDecisionToWire,
  sellerDepositAccountToWire,
  sellerNotificationToWire,
  sellerToWire,
  vehicleDetailsToWire,
} from '../internal/mapping/proposalMapper';
import type { ListRequest, PagedResult } from '../pagedResult';
import { DepositAccountType, DocumentType, ProposalParticipant, SellerDecision, SellerPersonType } from './enums';
import { validateDocumentFile } from './documentFile';
import type {
  CreateProposalRequest,
  DepositAccount,
  ProposalDetails,
  ProposalDocumentUpload,
  ProposalSummary,
  SellerCompany,
  SellerDepositAccount,
  SellerInfo,
  SellerNotificationRequest,
  VehicleDetails,
} from './types';

export interface ProposalsClient {
  /** Cria a proposta a partir de uma simulação feita com `storeCnpj` (`POST v2/proposal`). Devolve o `id_proposta`. */
  create(request: CreateProposalRequest): Promise<string>;

  /** Retrato atual da proposta, com etapas e documentos de cada participante (`GET v2/proposal/{id}`). */
  get(proposalId: string): Promise<ProposalDetails>;

  /** Lista as propostas, com paginação explícita (`GET v1/proposal`). */
  list(request?: ListRequest): Promise<PagedResult<ProposalSummary>>;

  /** Inclui ou substitui os dados do veículo (`POST v2/proposal/{id}/vehicle-detail`, `204`). */
  sendVehicleDetails(proposalId: string, details: VehicleDetails): Promise<void>;

  /** Inclui ou substitui a conta de recebimento de um refinanciamento (`POST v2/proposal/{id}/deposit-account`, `204`). */
  sendDepositAccount(proposalId: string, account: DepositAccount): Promise<void>;

  /**
   * Envia um documento (`POST v2/proposal/{id}/document`, `204`). O header `Idempotency-Key` é obrigatório na API.
   *
   * Recomendado: gere e persista uma `idempotencyKey` por envio, e reaproveite-a ao repetir o MESMO envio. Use uma
   * chave NOVA ao reenviar o documento para correção. Sem `idempotencyKey`, o SDK gera uma por chamada e a repete
   * em todas as tentativas automáticas dessa chamada.
   */
  uploadDocument(proposalId: string, upload: ProposalDocumentUpload, idempotencyKey?: string): Promise<void>;

  /**
   * Pede à Credicarro que convide o vendedor da intermediação (`POST v2/proposal/{id}/seller/notification`, `202`).
   * Só na notificação pela Credicarro; não é repetida automaticamente.
   */
  requestSellerNotification(proposalId: string, request: SellerNotificationRequest): Promise<void>;

  /** Informa o vendedor da intermediação (`POST v2/proposal/{id}/seller`, `201`). Não é repetida automaticamente. */
  sendSeller(proposalId: string, seller: SellerInfo): Promise<void>;

  /**
   * Registra o aceite ou a recusa do vendedor (`POST v2/proposal/{id}/seller/decision`, `204`).
   * Só na notificação própria; não é repetida automaticamente.
   */
  sendSellerDecision(proposalId: string, decision: SellerDecision): Promise<void>;

  /** Inclui ou substitui a conta de recebimento do vendedor (`POST v2/proposal/{id}/seller/deposit-account`, `204`). */
  sendSellerDepositAccount(proposalId: string, account: SellerDepositAccount): Promise<void>;

  /** Inclui os dados da empresa do vendedor lojista (`POST v2/proposal/{id}/seller/company`, `204`). Não é repetida automaticamente. */
  sendSellerCompany(proposalId: string, company: SellerCompany): Promise<void>;
}

export class ProposalsClientImpl implements ProposalsClient {
  constructor(
    private readonly executor: ApiRequestExecutor,
    private readonly documentUploadAttemptTimeoutMs: number,
  ) {}

  async create(request: CreateProposalRequest): Promise<string> {
    const response = await this.executor.post('v2/proposal', createProposalRequestToWire(request));
    ApiRequestExecutor.ensureSuccess(response);

    return (response.body as ProposalIdResponseWire).id_proposta;
  }

  async get(proposalId: string): Promise<ProposalDetails> {
    const response = await this.executor.get(`v2/proposal/${encodeURIComponent(proposalId)}`);
    ApiRequestExecutor.ensureSuccess(response);

    return proposalDetailsToPublic(response.body as ProposalDetailsWire);
  }

  async list(request?: ListRequest): Promise<PagedResult<ProposalSummary>> {
    const response = await this.executor.get(buildListPath('v1/proposal', request));
    ApiRequestExecutor.ensureSuccess(response);

    return pagedToPublic(response.body as PagedResultWire<ProposalSummaryWire>, proposalSummaryToPublic);
  }

  async sendVehicleDetails(proposalId: string, details: VehicleDetails): Promise<void> {
    const response = await this.executor.post(
      `v2/proposal/${encodeURIComponent(proposalId)}/vehicle-detail`,
      vehicleDetailsToWire(details),
    );
    ApiRequestExecutor.ensureSuccess(response);
  }

  async sendDepositAccount(proposalId: string, account: DepositAccount): Promise<void> {
    ensureKnownAccountType(account.accountType);

    const response = await this.executor.post(
      `v2/proposal/${encodeURIComponent(proposalId)}/deposit-account`,
      depositAccountToWire(account),
    );
    ApiRequestExecutor.ensureSuccess(response);
  }

  async uploadDocument(proposalId: string, upload: ProposalDocumentUpload, idempotencyKey?: string): Promise<void> {
    if (upload.participant === ProposalParticipant.Unknown || !(upload.participant in ProposalParticipant))
      throw new RangeError('participant deve ser Buyer, Seller ou Store.');

    if (upload.documentType === DocumentType.Unknown || !(upload.documentType in DocumentType))
      throw new RangeError('documentType deve ser um tipo de documento conhecido.');

    validateDocumentFile(upload.file);

    const response = await this.executor.post(
      `v2/proposal/${encodeURIComponent(proposalId)}/document`,
      documentUploadToWire(upload),
      { idempotencyKey, attemptTimeoutMs: this.documentUploadAttemptTimeoutMs },
    );
    ApiRequestExecutor.ensureSuccess(response);
  }

  async requestSellerNotification(proposalId: string, request: SellerNotificationRequest): Promise<void> {
    ensureKnownPersonType(request.personType);

    const response = await this.executor.post(
      `v2/proposal/${encodeURIComponent(proposalId)}/seller/notification`,
      sellerNotificationToWire(request),
    );
    ApiRequestExecutor.ensureSuccess(response);
  }

  async sendSeller(proposalId: string, seller: SellerInfo): Promise<void> {
    ensureKnownPersonType(seller.personType);

    if (seller.personType === SellerPersonType.Individual && !seller.cpf)
      throw new RangeError('cpf é obrigatório para o vendedor pessoa física.');

    if (seller.personType === SellerPersonType.Company && !seller.cnpj)
      throw new RangeError('cnpj é obrigatório para o vendedor lojista.');

    const response = await this.executor.post(`v2/proposal/${encodeURIComponent(proposalId)}/seller`, sellerToWire(seller));
    ApiRequestExecutor.ensureSuccess(response);
  }

  async sendSellerDecision(proposalId: string, decision: SellerDecision): Promise<void> {
    if (decision !== SellerDecision.Accepted && decision !== SellerDecision.Rejected)
      throw new RangeError('decision deve ser Accepted ou Rejected.');

    const response = await this.executor.post(
      `v2/proposal/${encodeURIComponent(proposalId)}/seller/decision`,
      sellerDecisionToWire(decision),
    );
    ApiRequestExecutor.ensureSuccess(response);
  }

  async sendSellerDepositAccount(proposalId: string, account: SellerDepositAccount): Promise<void> {
    ensureKnownAccountType(account.accountType);

    const response = await this.executor.post(
      `v2/proposal/${encodeURIComponent(proposalId)}/seller/deposit-account`,
      sellerDepositAccountToWire(account),
    );
    ApiRequestExecutor.ensureSuccess(response);
  }

  async sendSellerCompany(proposalId: string, company: SellerCompany): Promise<void> {
    if (company.openingDate instanceof Date && Number.isNaN(company.openingDate.getTime()))
      throw new RangeError('openingDate deve ser uma data válida.');

    const response = await this.executor.post(
      `v2/proposal/${encodeURIComponent(proposalId)}/seller/company`,
      sellerCompanyToWire(company),
    );
    ApiRequestExecutor.ensureSuccess(response);
  }
}

function ensureKnownPersonType(personType: SellerPersonType): void {
  if (personType !== SellerPersonType.Individual && personType !== SellerPersonType.Company)
    throw new RangeError('personType deve ser Individual ou Company.');
}

function ensureKnownAccountType(accountType: DepositAccountType): void {
  if (accountType !== DepositAccountType.Checking && accountType !== DepositAccountType.Savings && accountType !== DepositAccountType.Payment)
    throw new RangeError('accountType deve ser Checking, Savings ou Payment.');
}
