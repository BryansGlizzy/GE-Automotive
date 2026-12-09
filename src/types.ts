export type JobStage = 'scheduled' | 'en_route' | 'diagnosing' | 'in_progress' | 'completed';

export const JOB_STAGES: Array<{ id: JobStage; label: string; color: string }> = [
  { id: 'scheduled', label: 'Scheduled', color: '#64748b' },
  { id: 'en_route', label: 'En Route', color: '#f59e0b' },
  { id: 'diagnosing', label: 'Diagnosing', color: '#0ea5e9' },
  { id: 'in_progress', label: 'In Progress', color: '#0a66ff' },
  { id: 'completed', label: 'Completed', color: '#10b981' },
];

export type PhotoCategory = 'vin' | 'plate' | 'before' | 'during' | 'after' | 'diagnostic';

export const PHOTO_CATEGORIES: Array<{ id: PhotoCategory; label: string }> = [
  { id: 'vin', label: 'VIN' },
  { id: 'plate', label: 'Plate' },
  { id: 'before', label: 'Before' },
  { id: 'during', label: 'During' },
  { id: 'after', label: 'After' },
  { id: 'diagnostic', label: 'Diagnostic' },
];

export interface DecodedVin {
  vin: string;
  year: string;
  make: string;
  model: string;
  trim: string;
  engine: string;
  bodyClass: string;
  driveType: string;
  fuelType: string;
}

export interface OcrResult {
  source: 'ai_vision' | 'tesseract';
  vin: string;
  license_plate: string;
  state: string;
  odometer: string;
  rawText?: string;
}

export interface JobStatusRecord {
  stage: JobStage;
  notes?: string;
  updated_at: string;
}

export interface LaborLogRecord {
  description: string;
  hours: number;
  rate: number;
  includeBaseFee?: boolean;
  baseFee?: number;
  syncedToEstimate?: boolean;
  created_at: string;
}

export interface PartLogRecord {
  name: string;
  quantity: number;
  unitCost: number;
  unitPrice: number;
  syncedToExpense?: boolean;
  syncedToEstimate?: boolean;
  created_at: string;
}

export interface ServiceVehicleRecord {
  name: string;
  year?: string;
  make?: string;
  model?: string;
  vin?: string;
  plate?: string;
  startingOdometer?: number;
  businessUsePct: number;
  defaultGasRate?: number;
  linkedLedgerId?: string | null;
  created_at: string;
}

export interface FuelFillupRecord {
  vehicleId: string;
  date: string;
  gallons: number;
  pricePerGallon: number;
  totalCost: number;
  odometer?: number;
  mpg?: number;
  station?: string;
  syncedToExpense?: boolean;
  created_at: string;
}

export const MAINTENANCE_TYPES = [
  'Oil Change',
  'Tires',
  'Brakes',
  'Repair',
  'Insurance',
  'Registration',
  'Inspection',
  'Tools & Equipment',
  'Other',
] as const;

export type MaintenanceType = (typeof MAINTENANCE_TYPES)[number];

export interface MaintenanceRecord {
  vehicleId: string;
  date: string;
  serviceType: MaintenanceType;
  cost: number;
  odometer?: number;
  vendor?: string;
  notes?: string;
  nextDueMiles?: number;
  nextDueDate?: string;
  syncedToExpense?: boolean;
  created_at: string;
}

export interface MileageTripRecord {
  vehicleId: string;
  jobId?: string | null;
  jobTitle?: string;
  date: string;
  startAddress: string;
  destAddress: string;
  purpose: string;
  roundTrip: boolean;
  oneWayMiles: number;
  miles: number;
  estimatedMinutes?: number;
  created_at: string;
}

export interface OsmSettingsRecord {
  osrmUrl: string;
  photonUrl: string;
  allowPublicFallback: boolean;
  presets: Array<{ label: string; address: string }>;
}

// Subset of GlassExpense's GeAddonSdk used by GE-Automotive
export interface JobView {
  id: string;
  title: string;
  description: string | null;
  mode: 'expense' | 'budget';
  ledger_type?: string | null;
  client_name: string | null;
  client_address: string | null;
  client_email: string | null;
  client_phone: string | null;
  job_rate: number;
  start_date: string | null;
  end_date: string | null;
  is_archived: number;
  updated_at: string;
  locked?: boolean;
  intake?: {
    v: 1;
    vehicle?: { raw?: string; year?: string; make?: string; model?: string; engine?: string; vin?: string };
    location?: { raw?: string; street?: string; city?: string; region?: string; postal?: string; kind?: string };
    preferred?: { start?: string; end?: string; window?: string };
    fields?: Record<string, string>;
    services?: string[];
    partsPolicy?: string;
    symptoms?: string;
    quote?: { hourlyRate?: number; baseFee?: number };
  } | null;
}

export interface JobAttachmentView {
  id: string;
  job_id: string;
  user_id: string;
  user_name: string;
  app_id: string;
  category: string;
  file_url: string;
  mime: string;
  meta: { caption?: string; filename?: string; taken_at?: string };
  created_at: string;
}

export interface AppRecordView<T = any> {
  id: string;
  app_id: string;
  record_type: string;
  scope_type: 'job' | 'org' | 'user';
  scope_id: string;
  user_id: string;
  data: T;
  created_at: string;
  updated_at: string;
}

export interface GeAddonSdk {
  addonId: string;
  user: { id: string; username: string };
  host?: { name: string; homeUrl: string; iconUrl: string; addonIconUrl?: string };
  jobs: {
    list: () => Promise<JobView[]>;
    get: (jobId: string) => Promise<JobView | null>;
    updateIntake: (jobId: string, patch: { vehicle?: Record<string, string>; fields?: Record<string, string> }) => Promise<JobView | null>;
    appendEstimateItems: (jobId: string, items: Array<{ description: string; quantity: number; unitPrice: number; kind?: 'labor' | 'materials' | 'fee' | 'custom' }>) => Promise<{ invoiceId: string }>;
    setAddonCard: (jobId: string, card: { title: string; subtitle?: string; badges?: Array<{ label: string; value: string }>; actionLabel?: string } | null) => Promise<void>;
  };
  attachments: {
    list: (jobId: string, opts?: { appOnly?: boolean }) => Promise<JobAttachmentView[]>;
    upload: (jobId: string, file: File | Blob, opts?: { category?: string; caption?: string; filename?: string }) => Promise<JobAttachmentView>;
    downloadBlobUrl: (jobId: string, attachment: JobAttachmentView) => Promise<string>;
    remove: (jobId: string, attachmentId: string) => Promise<void>;
  };
  records: {
    list: <T = any>(scopeType: 'job' | 'org' | 'user', scopeId: string, recordType?: string) => Promise<AppRecordView<T>[]>;
    put: <T = any>(params: { id?: string; scopeType: 'job' | 'org' | 'user'; scopeId: string; recordType: string; data: T }) => Promise<AppRecordView<T>>;
    remove: (id: string) => Promise<void>;
  };
  expenses: {
    create: (jobId: string, input: { amount: number; description: string; entry_type?: 'expense' | 'income'; date?: string; receiptFile?: File | Blob | null }) => Promise<any>;
  };
  orgs: {
    list: () => Promise<any[]>;
    listMembers: (orgId: string) => Promise<any[]>;
    listAssignments: (orgId: string, jobId?: string) => Promise<any[]>;
  };
  ai: {
    getSettings: () => Promise<{ configured?: boolean; api_key?: string; base_url?: string; model?: string; use_on_device_ai?: boolean } | null>;
    vision: (input: { image: File | Blob; prompt: string; json?: boolean }) => Promise<{ content: string }>;
    ocrTextLocal: (file: File | Blob) => Promise<string>;
  };
  tax: {
    setContribution: (taxYear: number, data: {
      businessMiles?: number;
      vehicles?: Array<{ id: string; name: string; businessMiles: number; businessUsePct: number; linkedJobId?: string | null }>;
    }) => Promise<void>;
  };
  location?: {
    getCurrentPosition: (opts?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number }) => Promise<{ lat: number; lon: number; accuracy: number }>;
  };
  proxyFetch: <T = any>(
    proxyName: string,
    subpath?: string,
    init?: { method?: 'GET' | 'POST'; query?: Record<string, string | number | boolean | undefined>; body?: any; overrideBaseUrl?: string },
  ) => Promise<T>;
  getProxyEnv: () => Promise<{ osrmConfigured: boolean; photonConfigured: boolean; osrmUrl: string; photonUrl: string; region: string }>;
  addonFetch: <T = any>(subpath: string, init?: { method?: string; body?: any }) => Promise<T>;
}
