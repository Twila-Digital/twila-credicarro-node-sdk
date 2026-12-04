import type {
  ActionOwner,
  BiometryStatus,
  DepositAccountType,
  DocumentStatus,
  DocumentType,
  ProposalParticipant,
  ProposalStatus,
  ProposalStep,
  ProposalType,
  SellerDecision,
  SellerPersonType,
  StepSituation,
} from './enums';
import type { DocumentFile } from './documentFile';

export interface CreateProposalRequest {
  cpf: string;
  simulationId: string;
}

/** Etapa em que o participante está agora, a situação dela e quem precisa agir. */
export interface ActiveStep {
  step: ProposalStep;
  stepRaw: number;
  stepName: string;
  situation: StepSituation;
  situationRaw: number;
  situationName: string;
  actionOwner: ActionOwner;
  actionOwnerRaw: number;
  actionOwnerName: string;
}

export interface CompletedStep {
  step: ProposalStep;
  stepRaw: number;
  stepName: string;
  /** Data da última passagem pela etapa (ISO-8601). */
  date?: string;
}

export interface ProposalDocument {
  type: DocumentType;
  typeRaw: number;
  typeName: string;
  status: DocumentStatus;
  statusRaw: number;
  statusName: string;
  /** Motivo da recusa do documento, quando houver. */
  reason?: string;
}

/** Retrato de um participante (comprador, vendedor ou loja) em `ProposalDetails` e no webhook v2. */
export interface ProposalParticipantState {
  /** CPF (comprador e vendedor) ou CNPJ (loja). */
  document: string;
  biometry?: BiometryStatus;
  biometryRaw?: number;
  biometryName?: string;
  activeStep?: ActiveStep;
  completedSteps: CompletedStep[];
  documents: ProposalDocument[];
}

/** Dados da empresa do vendedor lojista, depois da etapa `DADOS_EMPRESA`. */
export interface SellerCompanyDetails {
  legalName: string;
  tradeName: string;
  cnpj: string;
  /** Data de abertura informada em `sendSellerCompany`. */
  openingDate: string;
}

/** Retrato do vendedor da intermediação: o do participante, mais tipo de pessoa, decisão e empresa. */
export interface ProposalSellerState extends ProposalParticipantState {
  personType: SellerPersonType;
  personTypeName: string;
  /** CNPJ do lojista. */
  cnpj?: string;
  decision?: SellerDecision;
  decisionName?: string;
  /** Data da decisão do vendedor (ISO-8601). */
  decisionDate?: string;
  /** Link para o vendedor pessoa física fazer a biometria. */
  biometryLink?: string;
  company?: SellerCompanyDetails;
}

/** Retrato atual da proposta (`GET v2/proposal/{id}`). */
export interface ProposalDetails {
  id: string;
  number: number;
  simulationId: string;
  status: ProposalStatus;
  statusRaw: number;
  statusName: string;
  type: ProposalType;
  createdAt: string;
  refusalReason?: string;
  biometryLink?: string;
  buyer?: ProposalParticipantState;
  seller?: ProposalSellerState;
  store?: ProposalParticipantState;
  /** `true` quando a proposta é de intermediação, com um vendedor terceiro. */
  intermediation: boolean;
}

/** Proposta na listagem e na consulta v1. */
export interface ProposalSummary {
  id: string;
  number: number;
  simulationId: string;
  type: ProposalType;
  status: ProposalStatus;
  statusName: string;
  buyerCpf: string;
  sellerCpf?: string;
  createdAt: string;
}

export interface VehicleDetails {
  renavam: string;
  chassis: string;
  licensePlate: string;
  color: string;
}

export interface DepositAccount {
  holderCpf: string;
  bankCode: string;
  branch: string;
  branchDigit: string;
  accountNumber: string;
  accountDigit: string;
  accountType: DepositAccountType;
}

export interface ProposalDocumentUpload {
  participant: ProposalParticipant;
  documentType: DocumentType;
  file: DocumentFile;
}

/** Pedido de notificação do vendedor pela Credicarro (`requestSellerNotification`). */
export interface SellerNotificationRequest {
  personType: SellerPersonType;
  /** E-mail do vendedor, que recebe o convite. */
  email: string;
  /** Exatamente no formato `+55 (DD) 99999-9999`. */
  phoneNumber: string;
}

/** Vendedor informado na intermediação (`sendSeller`). */
export interface SellerInfo {
  personType: SellerPersonType;
  /** Nome do vendedor ou razão social do lojista, até 150 caracteres. */
  name: string;
  /** CPF do vendedor pessoa física. Obrigatório com `SellerPersonType.Individual`. */
  cpf?: string;
  /** CNPJ do lojista. Obrigatório com `SellerPersonType.Company`. */
  cnpj?: string;
  email: string;
  /** Exatamente no formato `+55 (DD) 99999-9999`. */
  phoneNumber: string;
}

/** Conta de recebimento do vendedor da intermediação (`sendSellerDepositAccount`). */
export interface SellerDepositAccount {
  /** CPF do vendedor pessoa física ou CNPJ do lojista. */
  holderDocument: string;
  bankCode: string;
  branch: string;
  branchDigit: string;
  accountNumber: string;
  accountDigit: string;
  accountType: DepositAccountType;
}

/** Dados da empresa do vendedor lojista (`sendSellerCompany`). */
export interface SellerCompany {
  legalName: string;
  tradeName: string;
  /** Precisa ser o CNPJ do titular da conta de recebimento do vendedor. */
  cnpj: string;
  email: string;
  /** Exatamente no formato `+55 (DD) 99999-9999`. */
  phoneNumber: string;
  /** Data de abertura (`AAAA-MM-DD`), não futura. `Date` é enviado pela data em UTC. */
  openingDate: string | Date;
}

export enum PendingActionKind {
  SendDocuments = 1,
  CorrectDocuments = 2,
  SendVehicleDetails = 3,
  SendDepositAccount = 4,
  NotifySeller = 5,
  SendSellerDecision = 6,
  SendSellerDepositAccount = 7,
  SendSellerCompany = 8,
}

/** Ação que o integrador precisa executar para a proposta avançar. */
export interface PendingAction {
  participant: ProposalParticipant;
  step: ProposalStep;
  kind: PendingActionKind;
  /** Tipos de documento a enviar (`SendDocuments`) ou reenviar (`CorrectDocuments`). */
  documentTypes: DocumentType[];
  /** Códigos brutos de documentTypes, na mesma ordem (preserva tipos que o SDK ainda não conhece). */
  documentTypesRaw: number[];
}
