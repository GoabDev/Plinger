import { z } from "zod";
import type { ScouterProfile } from "../dashboard/scouters";
import type { ReferralEarning } from "../referrals/rules";

export const githubPatSchema = z.object({
  kind: z.literal("pat"),
  pat: z
    .string()
    .trim()
    .max(500, "Personal access token is too long")
    .regex(/^(?:ghp_|github_pat_|gho_|ghu_|ghs_)[A-Za-z0-9_]{20,}$/, "Enter a valid GitHub personal access token"),
});

export const bankDetailsSchema = z.object({
  kind: z.literal("bank"),
  bankName: z.string().trim().min(1, "Enter your bank name").max(120, "Bank name is too long"),
  accountName: z.string().trim().min(1, "Enter the name on the account").max(120, "Account name is too long"),
  accountNumber: z.string().trim().regex(/^\d{6,20}$/, "Enter a valid account number"),
});

export const scouterUpdateSchema = z.discriminatedUnion("kind", [githubPatSchema, bankDetailsSchema]);
export const proofReviewSchema = z.object({ status: z.enum(["confirmed", "rejected", "pending"]) });
export const earningsActionSchema = z.union([
  z.object({ action: z.literal("review"), status: z.enum(["confirmed", "rejected", "pending"]) }),
  z.object({ action: z.literal("payout"), status: z.literal("paid"), rateMicros: z.string().regex(/^\d+$/, "Invalid payout rate"), expectedStroops: z.string().regex(/^\d+$/).optional() }),
  z.object({ action: z.literal("payout"), status: z.literal("unpaid") }),
]);

const proofTypes = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
export const withdrawalProofFormSchema = z.object({
  transaction: z.string().trim().min(1, "Enter the Stellar transaction URL or hash").max(300, "Transaction reference is too long"),
  proof: z
    .custom<FileList>((value) => typeof FileList !== "undefined" && value instanceof FileList && value.length === 1, "Choose a withdrawal proof")
    .refine((files) => Boolean(files.item(0)?.size && files.item(0)!.size <= 10 * 1024 * 1024), "Upload a file up to 10 MB")
    .refine((files) => proofTypes.includes(files.item(0)?.type ?? ""), "Upload a PNG, JPG, WebP, or PDF"),
});

export type GithubPatInput = z.infer<typeof githubPatSchema>;
export type BankDetailsInput = z.infer<typeof bankDetailsSchema>;
export type ProofReviewInput = z.infer<typeof proofReviewSchema>;
export type EarningsActionInput = z.infer<typeof earningsActionSchema>;
export type WithdrawalProofFormInput = z.infer<typeof withdrawalProofFormSchema>;

export type ScouterPrivateState = {
  patUploaded: boolean;
  patUpdatedAt: string | null;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankUpdatedAt: string | null;
};

export type WithdrawalProofSummary = Partial<Pick<ReferralEarning, "wave10" | "referralRoundId" | "referralRoundName" | "referralEligible" | "bonusPaidStroops" | "bonusPaidKobo">> & {
  id: string;
  filename: string;
  status: string;
  created_at: string;
  reviewed_at: string | null;
  transaction_hash: string | null;
  amount_stroops: string | null;
  asset_code: string | null;
  source_account: string | null;
  destination_account: string | null;
  ledger: number | null;
  transaction_created_at: string | null;
  chain_verified_at: string | null;
  payout_status: "unpaid" | "paid";
  paid_at: string | null;
  payout_scouter_share_stroops: string | null;
  payout_exchange_rate_micros: string | null;
  payout_amount_kobo: string | null;
  payout_rate_source: string | null;
  payout_rate_updated_at: string | null;
  payout_rate_is_fallback: boolean | null;
};

export type AdminEarningClaim = WithdrawalProofSummary & {
  account_id: number;
  operation_id: string;
  profile: {
    account_id: number;
    account_login: string;
    bank_name: string | null;
    bank_account_name: string | null;
    bank_account_number: string | null;
  } | null;
};

export type UsdNgnRate = {
  rateMicros: string;
  updatedAt: string | null;
  nextUpdateAt: string | null;
  sourceUrl: string;
  isFallback: boolean;
};

export type AdminEarningsData = { claims: AdminEarningClaim[]; exchangeRate: UsdNgnRate };

export type ScouterPortalData = {
  work: ScouterProfile | null;
  profile: ScouterPrivateState;
  proofs: WithdrawalProofSummary[];
  exchangeRate: UsdNgnRate;
};
