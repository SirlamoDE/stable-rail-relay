export type RegionalIdType = "bvn" | "nin" | "tin" | "cpf" | "cnpj" | "curp" | "rfc" | "passport";

export interface CanonicalParty {
  customerId: string;
  isSelf: boolean;
  legalName: string;
  accountOrWallet: string;
  walletType?: "self_custodied" | "hosted" | "external";
  walletAttestedOwnershipAt?: string; // ISO-8601 timestamp
  address: {
    streetLine1: string;
    city: string;
    state?: string;
    postalCode?: string;
    countryIso3: string; // e.g., "NGA", "BRA", "MEX", "GBR"
  };
  idDocument: {
    type: RegionalIdType;
    number: string;
    issuingCountryIso3: string;
  };
}

export interface CrossBorderIntent {
  correlationId: string; // Your master idempotency & trace UUID
  amount: string;
  sourceCurrency: string;
  destinationCurrency: string;
  hasOnChainLeg: boolean;
  isInternalEcosystem: boolean;
  originator: CanonicalParty;
  beneficiary: CanonicalParty;
}

// 1. Maps to Bridge / VASP Stablecoin Travel Rule Payload
export function toTravelRulePayload(intent: CrossBorderIntent) {
  if (!intent.hasOnChainLeg || intent.isInternalEcosystem) {
    return null; // Travel Rule not required per FATF/Bridge matrix
  }

  return {
    originator: {
      is_self: intent.originator.isSelf,
      name: intent.originator.legalName,
      wallet_type: intent.originator.walletType ?? "hosted",
      ...(intent.originator.walletAttestedOwnershipAt && {
        wallet_attested_ownership_at: intent.originator.walletAttestedOwnershipAt,
      }),
      address: {
        street_line_1: intent.originator.address.streetLine1,
        city: intent.originator.address.city,
        state: intent.originator.address.state,
        postal_code: intent.originator.address.postalCode,
        country: intent.originator.address.countryIso3,
      },
      identifying_information: [
        {
          type: intent.originator.idDocument.type,
          number: intent.originator.idDocument.number,
          issuing_country: intent.originator.idDocument.issuingCountryIso3,
        },
      ],
    },
    beneficiary: {
      is_self: intent.beneficiary.isSelf,
      name: intent.beneficiary.legalName,
      wallet_type: intent.beneficiary.walletType ?? "external",
      address: {
        street_line_1: intent.beneficiary.address.streetLine1,
        city: intent.beneficiary.address.city,
        country: intent.beneficiary.address.countryIso3,
      },
    },
  };
}

// 2. Maps to ISO 20022 (pacs.008) Bank Wire Structure
export function toIso20022Pacs008(intent: CrossBorderIntent) {
  return {
    GrpHdr: {
      MsgId: intent.correlationId,
      CreDtTm: new Date().toISOString(),
      NbOfTxs: "1",
    },
    CdtTrfTxInf: {
      PmtId: { UETR: intent.correlationId },
      IntrBkSttlmAmt: { Ccy: intent.destinationCurrency, Value: intent.amount },
      Dbtr: {
        Nm: intent.originator.legalName,
        PstlAdr: { Ctry: intent.originator.address.countryIso3, TwnNm: intent.originator.address.city },
        Id: { PrvtId: { Othr: { Id: intent.originator.idDocument.number, SchmeNm: intent.originator.idDocument.type.toUpperCase() } } },
      },
      DbtrAcct: { Id: { Othr: { Id: intent.originator.accountOrWallet } } },
      Cdtr: {
        Nm: intent.beneficiary.legalName,
        PstlAdr: { Ctry: intent.beneficiary.address.countryIso3, TwnNm: intent.beneficiary.address.city },
      },
      CdtrAcct: { Id: { Othr: { Id: intent.beneficiary.accountOrWallet } } },
    },
  };
}
