export type ComponentStatus = 'nominal' | 'degraded' | 'offline' | 'thermal_spike';
export type ZoneId = 'ZONE-A' | 'ZONE-B';
export type DeploymentVerdictType = 'SHIP' | 'CAUTION' | 'HOLD_DEPLOY';

export interface CoolingUnit {
  id: string;
  name: string;
  vendor: string;
  model: string;
  zones: ZoneId[];
  primaryZone: ZoneId;
  ratedCapacityKw: number;
  /** Most heat this unit can carry to a zone other than its primary one, limited by the cross-tie manifold. */
  crossTieLimitKw: number;
  flowRateLpm: number;
  supplyTempC: number;
  status: ComponentStatus;
}

export interface PowerBus {
  id: string;
  name: string;
  vendor: string;
  zones: ZoneId[];
  ratedCapacityKw: number;
  /** Fraction of the breaker rating allowed for continuous load (0.8 = the usual 80% rule). */
  continuousLoadFactor: number;
  status: ComponentStatus;
}

export interface GpuRack {
  id: string;
  name: string;
  zone: ZoneId;
  aisle: 'A' | 'B';
  slot: number; // 1..4
  hardwareProfile: string;
  gpuCount: number;
  basePowerKw: number;
  extraPowerKw: number;
  baseInletTempC: number;
  maxSafeInletTempC: number;
  criticalTripTempC: number;
  coolingUnits: string[];
  primaryBus: string;
  secondaryBus: string;
  workload: string;
  workloadTier: 'training' | 'inference' | 'storage' | 'control';
  status: ComponentStatus;
}

export interface LinkedJiraIssue {
  key: string;
  summary: string;
  status: string;
  priority: string;
  issueType: 'maintenance' | 'incident' | 'release' | 'hold';
  componentIds: string[];
  url: string;
  isLive: boolean;
}

export interface LinkedConfluenceRunbook {
  id: string;
  title: string;
  spaceKey: string;
  oemVendor: string;
  componentIds: string[];
  excerpt: string;
  url: string;
  isLive: boolean;
}

export interface DcimAdvisory {
  externalId: string;
  objectType: 'atlassian:work-item' | 'atlassian:document';
  title: string;
  severity: 'critical' | 'warning' | 'info';
  componentIds: string[];
  sourceSystem: string;
  summary: string;
  updatedAt: string;
  syncedToTwg: boolean;
}

export interface ActiveMaintenanceHold {
  id: string;
  issueKey: string;
  issueUrl: string;
  componentId: string;
  /** Racks whose deployments this hold blocks (the racks that depend on the component). */
  coveredRackIds: string[];
  reason: string;
  createdAt: string;
  isLive: boolean;
}

/** Planned work that will take a component out of service for a known period. */
export interface MaintenanceWindow {
  id: string;
  componentId: string;
  startsAt: string;
  endsAt: string;
  /** The Jira issue that schedules the work, if there is one. */
  issueKey?: string;
  summary: string;
}

export interface FacilityState {
  facilityId: string;
  facilityName: string;
  region: string;
  seeded: boolean;
  seededAt?: string;
  projectKey?: string;
  siteUrl?: string;
  coolingUnits: CoolingUnit[];
  powerBuses: PowerBus[];
  racks: GpuRack[];
  jiraIssues: LinkedJiraIssue[];
  confluenceRunbooks: LinkedConfluenceRunbook[];
  dcimAdvisories: DcimAdvisory[];
  activeHolds: ActiveMaintenanceHold[];
  /** Planned outages. The gate checks them against a workload's expected runtime. */
  maintenanceWindows?: MaintenanceWindow[];
  lastTwgSyncAt?: string;
  /** Set when an admin connects the Teamwork Graph connector; required for ingestion. */
  twgConnectionId?: string;
  twgSyncMode?: 'live' | 'not_connected' | 'error';
}

export interface RackImpact {
  rackId: string;
  zone: ZoneId;
  workload: string;
  basePowerKw: number;
  effectivePowerKw: number;
  baseInletTempC: number;
  /** Steady-state inlet temperature the rack settles at if nothing changes. */
  projectedInletTempC: number;
  deltaTempC: number;
  projectedExhaustTempC: number;
  maxSafeInletTempC: number;
  criticalTripTempC: number;
  /** Share of this rack's heat that no cooling unit can absorb, in kW. */
  uncooledHeatKw: number;
  powerRedundancy: 'A+B_DUAL' | 'SINGLE_CORDED' | 'OVERLOADED' | 'NO_POWER';
  thermalState: 'NOMINAL' | 'ELEVATED' | 'THROTTLING' | 'CRITICAL_TRIP';
  /** Minutes until inlet crosses the GPU throttle limit, or null if it never does. */
  throttleEtaMinutes: number | null;
  /** Minutes until inlet crosses the emergency trip limit, or null if it never does. */
  tripEtaMinutes: number | null;
  /** Time constant of the first-order thermal response used for the ETAs and the runway chart. */
  thermalTauMinutes: number;
  /** Issue key of the maintenance hold that blocks deployments to this rack, if any. */
  heldBy: string | null;
  severity: 'none' | 'warning' | 'critical';
  reasons: string[];
}

export interface ShockwaveEdge {
  from: string;
  to: string;
  hop: 1 | 2 | 3;
  kind: 'cooling' | 'power' | 'workload' | 'jira' | 'confluence' | 'twg';
  severity: 'warning' | 'critical';
  label: string;
}

export interface ZoneThermal {
  zone: ZoneId;
  heatLoadKw: number;
  /** Cooling the zone is actually receiving after allocation across units and cross-ties. */
  suppliedKw: number;
  /** Extra cooling the zone could still draw before running out. */
  spareKw: number;
  /** Heat that no unit can absorb. Greater than zero means the zone is heating up. */
  deficitKw: number;
}

export interface BusLoad {
  busId: string;
  status: ComponentStatus;
  loadKw: number;
  continuousLimitKw: number;
  loadPct: number;
}

/** One line of the Ship-Confidence score, so every point is explainable. */
export interface ScoreFactor {
  label: string;
  points: number;
}

/** What would happen if one more component failed right now. */
export interface Contingency {
  componentId: string;
  kind: 'cooling' | 'power';
  survivable: boolean;
  verdict: DeploymentVerdictType;
  shipConfidenceScore: number;
  criticalRackIds: string[];
  peakInletTempC: number;
  minThrottleEtaMinutes: number | null;
  summary: string;
}

export interface BlastRadiusResult {
  evaluatedAt: string;
  triggerComponentId: string | null;
  triggerScenario: ComponentStatus | 'nominal';
  shipConfidenceScore: number; // 0..100
  scoreBreakdown: ScoreFactor[];
  verdict: DeploymentVerdictType;
  headline: string;
  metrics: {
    totalHallLoadKw: number;
    activeCoolingCapacityKw: number;
    coolingHeadroomKw: number;
    uncooledHeatKw: number;
    /** True when every cooling unit is in service and every zone's heat is absorbed. */
    coolingRedundancyIntact: boolean;
    activePowerCapacityKw: number;
    /** Hall load as a share of the continuous rating of the single bus that would carry it alone. */
    singleBusFailoverLoadPct: number;
    failoverSpareKw: number;
    /** True when both buses are in service and either one could carry the hall alone. */
    powerRedundancyIntact: boolean;
    peakInletTempC: number;
    peakDeltaTempC: number;
    minThrottleEtaMinutes: number | null;
    affectedRackCount: number;
    criticalRackCount: number;
    blockedReleaseCount: number;
  };
  zoneThermal: ZoneThermal[];
  busLoads: BusLoad[];
  rackImpacts: RackImpact[];
  shockwaveEdges: ShockwaveEdge[];
  impactedJiraIssues: LinkedJiraIssue[];
  relevantRunbooks: LinkedConfluenceRunbook[];
  relevantAdvisories: DcimAdvisory[];
  /** Single-failure what-ifs from the current state, worst first. Empty for nested simulations. */
  contingencies: Contingency[];
  blockers: string[];
  recommendedActions: string[];
}

export interface DeploymentWindowCheck {
  targetRackOrZone: string;
  workloadName: string;
  additionalPowerKw: number;
  verdict: DeploymentVerdictType;
  shipConfidenceScore: number;
  safeToDeploy: boolean;
  summary: string;
  blockers: string[];
  cautions: string[];
  margins: {
    targetPeakInletTempC: number;
    inletThrottleLimitC: number;
    zoneCoolingSpareKw: number;
    failoverBusSpareKw: number;
  } | null;
  affectedRacks: RackImpact[];
  linkedJiraIssues: LinkedJiraIssue[];
  linkedRunbooks: LinkedConfluenceRunbook[];
  linkedAdvisories: DcimAdvisory[];
  activeHolds: ActiveMaintenanceHold[];
  /** Runtime the answer covers, in hours. 0 means this moment only. */
  expectedRuntimeHours: number;
  /** Planned maintenance that falls inside that runtime and touches the hall. */
  plannedMaintenance: MaintenanceWindow[];
}
