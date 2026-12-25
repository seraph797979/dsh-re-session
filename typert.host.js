/* Hand-written in the exact shape @deepseek-ai/dsh-typert-generator emits
 * (that generator is not shipped in the installed distribution). Keep the
 * manifest below in sync with the method signatures in index.js. */
import { z } from 'zod'

import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'

let _sessionList$schema$value
const _sessionList$schema = () => (_sessionList$schema$value ??= z.array(z.object({
  id: z.string(),
  workspace: z.string(),
  bytes: z.number(),
  mtime: z.number(),
})))

let _generateResult$schema$value
const _generateResult$schema = () => (_generateResult$schema$value ??= z.object({
  ok: z.boolean(),
  path: z.string().optional(),
  chars: z.number().optional(),
  sourceFile: z.string().optional(),
  error: z.string().optional(),
  stats: z.record(z.string(), z.number()).optional(),
}))

let _readResult$schema$value
const _readResult$schema = () => (_readResult$schema$value ??= z.object({
  ok: z.boolean(),
  path: z.string().optional(),
  markdown: z.string().optional(),
  error: z.string().optional(),
}))

let _infoResult$schema$value
const _infoResult$schema = () => (_infoResult$schema$value ??= z.object({
  ok: z.boolean(),
  dir: z.string(),
  storeDir: z.string(),
  stores: z.array(z.string()),
}))

const _generateInput$schema = () => z.object({
  sessionId: z.string(),
  limitRounds: z.number().optional(),
  maxDecisions: z.number().optional(),
  maxFiles: z.number().optional(),
  maxErrors: z.number().optional(),
  includeEngram: z.boolean().optional(),
  useSessionFilter: z.boolean().optional(),
})

let _limit$schema$value
const _limit$schema = () => (_limit$schema$value ??= z.number())
let _filePath$schema$value
const _filePath$schema = () => (_filePath$schema$value ??= z.string())

const _listMemoryInput$schema = () => z.object({
  limit: z.number().optional(),
  offset: z.number().optional(),
  query: z.string().optional(),
  dbFile: z.string().optional(),
})

const _listMemoryResult$schema = () => z.object({
  total: z.number(),
  limit: z.number(),
  offset: z.number(),
  nodes: z.array(z.object({
    id: z.string(),
    store: z.string(),
    scope: z.string().optional(),
    kind: z.string().optional(),
    content: z.string(),
    importance: z.number().optional(),
    createdAt: z.number().optional(),
    sourceSessionId: z.string().nullable().optional(),
    room: z.string().nullable().optional(),
  })),
})

const _writeMemoryInput$schema = () => z.object({
  action: z.enum(['update', 'delete', 'add']),
  id: z.string().optional(),
  content: z.string().optional(),
  kind: z.string().optional(),
  scope: z.string().optional(),
  room: z.string().optional(),
  importance: z.number().optional(),
  sessionId: z.string().optional(),
  dbFile: z.string().optional(),
})

const _writeMemoryResult$schema = () => z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  id: z.string().optional(),
  store: z.string().optional(),
  changed: z.boolean().optional(),
})

const _archiveSettings$schema = () => z.object({
  enabled: z.boolean(),
  keepRecentRounds: z.number(),
  summaryBatchRounds: z.number(),
  summaryMaxInputTokens: z.number(),
  summaryMaxOutputTokens: z.number(),
  summaryRetries: z.number(),
  summaryMode: z.enum(['llm', 'local', 'truncate']),
  summaryProvider: z.string().optional(),
  summaryModel: z.string().optional(),
  archiveTag: z.string(),
  scope: z.string(),
  writeHandoffFile: z.boolean(),
})

const _tokenGuardInput$schema = () => z.object({
  action: z.enum(['read', 'configure', 'clear', 'summarize', 'archiveProgress']),
  sessionId: z.string().optional(),
  limits: z.object({
    enabled: z.boolean().optional(),
    soft: z.number().optional(),
    hard: z.number().optional(),
    fuse: z.number().optional(),
    monitorSubRequests: z.boolean().optional(),
  }).optional(),
  requestId: z.string().optional(),
  archive: z.object({
    enabled: z.boolean().optional(),
    keepRecentRounds: z.number().optional(),
    summaryBatchRounds: z.number().optional(),
    summaryMaxInputTokens: z.number().optional(),
    summaryMaxOutputTokens: z.number().optional(),
    summaryRetries: z.number().optional(),
    summaryMode: z.enum(['llm', 'local', 'truncate']).optional(),
    summaryProvider: z.string().optional(),
    summaryModel: z.string().optional(),
    archiveTag: z.string().optional(),
    scope: z.string().optional(),
    writeHandoffFile: z.boolean().optional(),
  }).optional(),
})

const _tokenGuardResult$schema = () => z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  limits: z.object({
    enabled: z.boolean(),
    soft: z.number(),
    hard: z.number(),
    fuse: z.number(),
    monitorSubRequests: z.boolean(),
  }).optional(),
  sessions: z.array(z.object({
    sessionId: z.string(),
    tokens: z.number(),
    zone: z.string(),
    at: z.number(),
    limit: z.number().optional(),
  })).optional(),
  alerts: z.array(z.object({
    at: z.number(),
    sessionId: z.string(),
    tokens: z.number(),
    zone: z.string(),
  })).optional(),
  lastBlock: z.any().optional(),
  summarized: z.boolean().optional(),
  detail: z.any().optional(),
  archive: _archiveSettings$schema().optional(),
  progress: z.object({
    phase: z.string(),
    done: z.number(),
    total: z.number(),
    message: z.string(),
    startedAt: z.number(),
    updatedAt: z.number(),
    finished: z.boolean(),
  }).nullable().optional(),
})

const _archiveInput$schema = () => z.object({
  sessionId: z.string(),
  dryRun: z.boolean().optional(),
  enabled: z.boolean().optional(),
  keepRecentRounds: z.number().optional(),
  summaryBatchRounds: z.number().optional(),
  summaryMaxInputTokens: z.number().optional(),
  summaryMaxOutputTokens: z.number().optional(),
  summaryRetries: z.number().optional(),
  summaryMode: z.enum(['llm', 'local', 'truncate']).optional(),
  summaryProvider: z.string().optional(),
  summaryModel: z.string().optional(),
  scope: z.string().optional(),
  writeHandoffFile: z.boolean().optional(),
})

const _archiveResult$schema = () => z.object({
  ok: z.boolean(),
  archived: z.boolean(),
  error: z.string().optional(),
  code: z.string().optional(),
  reason: z.string().optional(),
  dryRun: z.boolean().optional(),
  plan: z.any().optional(),
  options: z.array(z.string()).optional(),
  detail: z.any().optional(),
  archivedTurns: z.array(z.number()).optional(),
  shadowedCount: z.number().optional(),
  shadowedTokenCount: z.number().optional(),
  batches: z.array(z.object({ turns: z.array(z.number()), tokens: z.number() })).optional(),
  engramSaved: z.number().optional(),
  handoffFile: z.string().nullable().optional(),
  surfaceBefore: z.number().optional(),
  surfaceAfter: z.number().optional(),
  tokensBefore: z.number().nullable().optional(),
  tokensAfter: z.number().nullable().optional(),
})

const _agentLimitsResult$schema = () => z.object({
  ok: z.boolean(),
  markdown: z.string().optional(),
  error: z.string().optional(),
})

const _rule$schema = () => z.object({
  id: z.string(),
  title: z.string(),
  text: z.string(),
  enabled: z.boolean(),
  builtin: z.boolean().optional(),
})

const _rulesStatus$schema = () => z.object({
  installed: z.boolean(),
  activeCount: z.number(),
  errors: z.array(z.string()),
})

const _rulesInput$schema = () => z.object({
  action: z.enum(['read', 'save']).optional(),
  rules: z.array(_rule$schema()).optional(),
})

const _rulesResult$schema = () => z.object({
  ok: z.boolean(),
  rules: z.array(_rule$schema()).optional(),
  status: _rulesStatus$schema().optional(),
  error: z.string().optional(),
})

const _loopGuardSettings$schema = () => z.object({
  enabled: z.boolean(),
  thinkingOnlyMs: z.number(),
  maxThinkingChars: z.number(),
  repeatThreshold: z.number(),
  targetRepeatThreshold: z.number(),
  maxToolCallsPerTurn: z.number(),
  maxTurnMinutes: z.number(),
})

const _stepGuardSettings$schema = () => z.object({
  enabled: z.boolean(),
  maxSteps: z.number(),
})

const _largeContentSettings$schema = () => z.object({
  enabled: z.boolean(),
})

const _loopGuardInput$schema = () => z.object({
  action: z.enum(['read', 'configure']).optional(),
  settings: _loopGuardSettings$schema().optional(),
  stepGuard: _stepGuardSettings$schema().optional(),
  largeContent: _largeContentSettings$schema().optional(),
})

const _loopGuardResult$schema = () => z.object({
  ok: z.boolean(),
  settings: _loopGuardSettings$schema().optional(),
  stepGuard: _stepGuardSettings$schema().optional(),
  largeContent: _largeContentSettings$schema().optional(),
  status: z.object({
    installed: z.boolean(),
    listeners: z.number(),
    errors: z.array(z.string()),
    lastTrip: z.any().optional(),
  }).optional(),
  stepStatus: z.object({
    enabled: z.boolean().optional(),
    maxSteps: z.number().optional(),
    promptInstalled: z.boolean().optional(),
    errors: z.array(z.string()).optional(),
    lastArm: z.any().optional(),
    finalSummary: z.any().optional(),
  }).optional(),
  error: z.string().optional(),
})

const _reSessionInput$schema = () => z.object({
  action: z.enum(['list', 'get', 'search', 'stats', 'remove', 'prune', 'readSettings', 'configure', 'searchSessions', 'indexSessions', 'doctor', 'injectState']),
  id: z.string().optional(),
  query: z.string().optional(),
  sessionId: z.string().optional(),
  offset: z.number().optional(),
  limit: z.number().optional(),
  force: z.boolean().optional(),
  settings: z.record(z.string(), z.any()).optional(),
})

const _reSessionResult$schema = () => z.object({
  ok: z.boolean(),
  error: z.string().optional(),
  items: z.any().optional(),
  item: z.any().optional(),
  matches: z.any().optional(),
  mode: z.string().optional(),
  stats: z.any().optional(),
  settings: z.any().optional(),
  doctor: z.any().optional(),
  removed: z.boolean().optional(),
  path: z.string().optional(),
  count: z.number().optional(),
  sessionIndex: z.any().optional(),
  stateBlock: z.string().optional(),
})

const $remote = createTypertRemoteInfo({
  package: 'dsh-re-session',
  methods: {
    'handoffWidget/listSessions': {
      service: 'handoffWidget',
      description: 'List session logs across this machine\'s workspaces, newest first.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'limit',
        wire: 'limit',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/listSessions:limit',
          create: _limit$schema,
          description: 'maximum sessions returned',
          jsonSchema: { type: 'number' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/listSessions:limit',
          create: _limit$schema,
          description: 'maximum sessions returned',
          jsonSchema: { type: 'number' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/listSessions:result',
        create: _sessionList$schema,
        description: 'newest-first session summaries',
        jsonSchema: { type: 'array', items: { type: 'object' } },
      },
    },
    'handoffWidget/generate': {
      service: 'handoffWidget',
      description: 'Extract a handoff document from one session log and write it to disk. ' +
        'The document is assembled by mechanical rules and contains no raw conversation history.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/generate:request',
          create: _generateInput$schema,
          description: 'session id plus extraction limits',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/generate:request',
          create: _generateInput$schema,
          description: 'session id plus extraction limits',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/generate:result',
        create: _generateResult$schema,
        description: 'absolute path written plus extraction statistics',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/read': {
      service: 'handoffWidget',
      description: 'Read back a generated handoff document for preview.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'filePath',
        wire: 'filePath',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/read:filePath',
          create: _filePath$schema,
          description: 'absolute path returned by generate',
          jsonSchema: { type: 'string' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/read:filePath',
          create: _filePath$schema,
          description: 'absolute path returned by generate',
          jsonSchema: { type: 'string' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/read:result',
        create: _readResult$schema,
        description: 'the document text',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/info': {
      service: 'handoffWidget',
      description: 'Report the handoff output directory and the engram stores on this machine.',
      invocation: { kind: 'direct' },
      parameters: [],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/info:result',
        create: _infoResult$schema,
        description: 'output directories and store names',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/agentLimits': {
      service: 'handoffWidget',
      description: 'Suggested AGENTS.md practices for the user to copy; read-only.',
      invocation: { kind: 'direct' },
      parameters: [],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/agentLimits:result',
        create: _agentLimitsResult$schema,
        description: 'suggested AGENTS.md practices text',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/rules': {
      service: 'handoffWidget',
      description: 'Read or save prompt rules injected into the system prompt.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/rules:request',
          create: _rulesInput$schema,
          description: 'read rules or save the checked rule list',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/rules:request',
          create: _rulesInput$schema,
          description: 'read rules or save the checked rule list',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/rules:result',
        create: _rulesResult$schema,
        description: 'rules and their injection status',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/loopGuard': {
      service: 'handoffWidget',
      description: 'Read or save the pure-thinking and tool-call repetition guard.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/loopGuard:request',
          create: _loopGuardInput$schema,
          description: 'read guard settings or configure them',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/loopGuard:request',
          create: _loopGuardInput$schema,
          description: 'read guard settings or configure them',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/loopGuard:result',
        create: _loopGuardResult$schema,
        description: 'guard settings and status',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/reSession': {
      service: 'handoffWidget',
      description: 'Archive search/get/stats/remove, session search, settings and doctor for re-session.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/reSession:request',
          create: _reSessionInput$schema,
          description: 'action plus optional ids, query, paging and settings',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/reSession:request',
          create: _reSessionInput$schema,
          description: 'action plus optional ids, query, paging and settings',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/reSession:result',
        create: _reSessionResult$schema,
        description: 'operation result, items, stats, settings or doctor checks',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/listMemory': {
      service: 'handoffWidget',
      description: 'Browse engram memory entries, newest first, with an optional content filter.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/listMemory:request',
          create: _listMemoryInput$schema,
          description: 'paging plus an optional substring filter',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/listMemory:request',
          create: _listMemoryInput$schema,
          description: 'paging plus an optional substring filter',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/listMemory:result',
        create: _listMemoryResult$schema,
        description: 'a page of entries plus the total count',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/writeMemory': {
      service: 'handoffWidget',
      description: 'Update, delete or add one engram entry. The action names which mutation runs.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/writeMemory:request',
          create: _writeMemoryInput$schema,
          description: 'mutating action plus its target',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/writeMemory:request',
          create: _writeMemoryInput$schema,
          description: 'mutating action plus its target',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/writeMemory:result',
        create: _writeMemoryResult$schema,
        description: 'whether the mutation was applied',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/tokenGuard': {
      service: 'handoffWidget',
      description: 'Read or change the outbound token guard, and inspect its latest measurements.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/tokenGuard:request',
          create: _tokenGuardInput$schema,
          description: 'read, configure or clear a block',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/tokenGuard:request',
          create: _tokenGuardInput$schema,
          description: 'read, configure or clear a block',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/tokenGuard:result',
        create: _tokenGuardResult$schema,
        description: 'limits, measurements and any pending block',
        jsonSchema: { type: 'object' },
      },
    },
    'handoffWidget/archive': {
      service: 'handoffWidget',
      description: 'Archive older completed rounds into engram and replace them with one checkpoint summary, keeping only the recent rounds in the live session surface.',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/archive:request',
          create: _archiveInput$schema,
          description: 'live session id, archive settings and dryRun',
          jsonSchema: { type: 'object' },
        },
        strictCodec: {
          mode: 'strict',
          typeSymbol: 'dsh-re-session#handoffWidget/archive:request',
          create: _archiveInput$schema,
          description: 'live session id, archive settings and dryRun',
          jsonSchema: { type: 'object' },
        },
      }],
      result: {
        mode: 'strict',
        typeSymbol: 'dsh-re-session#handoffWidget/archive:result',
        create: _archiveResult$schema,
        description: 'what was archived or why it failed',
        jsonSchema: { type: 'object' },
      },
    },
  },
}, z)

export const TYPERT = {
  package: 'dsh-re-session',
  face: 'host',
  schemas: [],
  get invocations() { return $remote.descriptors },
  model: {
    services: [{
      description: 'Extracts compact handoff documents from session logs and the engram store.',
      summary: 'Extracts compact handoff documents from session logs and the engram store.',
      tags: [],
      jsDoc: '/** Extracts compact handoff documents from session logs and the engram store. */',
      key: 'handoffWidget',
      exportName: 'default',
      members: [
        {
          kind: 'method',
          name: 'listSessions',
          signature: 'async listSessions(limit?: number): Promise<SessionSummary[]>',
          summary: 'List session logs across this machine\'s workspaces, newest first.',
          jsDoc: '/** List session logs across workspaces, newest first. */',
        },
        {
          kind: 'method',
          name: 'generate',
          signature: 'async generate(request: GenerateRequest): Promise<GenerateResult>',
          summary: 'Extract a handoff document from one session log and write it to disk.',
          jsDoc: '/** Build a handoff document and write it to disk. */',
        },
        {
          kind: 'method',
          name: 'read',
          signature: 'async read(filePath: string): Promise<ReadResult>',
          summary: 'Read back a generated handoff document for preview.',
          jsDoc: '/** Read back a generated handoff document. */',
        },
        {
          kind: 'method',
          name: 'info',
          signature: 'async info(): Promise<InfoResult>',
          summary: 'Report the handoff output directory and the engram stores.',
          jsDoc: '/** Report output directories and store names. */',
        },
        {
          kind: 'method',
          name: 'agentLimits',
          signature: 'async agentLimits(): Promise<AgentLimitsResult>',
          summary: 'Read the suggested AGENTS.md practices shown to the user.',
          jsDoc: '/** Suggested AGENTS.md practices; copy-only. */',
        },
        {
          kind: 'method',
          name: 'listMemory',
          signature: 'async listMemory(request: ListMemoryRequest): Promise<ListMemoryResult>',
          summary: 'Browse engram memory entries, newest first, with an optional content filter.',
          jsDoc: '/** Browse engram entries with paging and a filter. */',
        },
        {
          kind: 'method',
          name: 'writeMemory',
          signature: 'async writeMemory(request: WriteMemoryRequest): Promise<WriteMemoryResult>',
          summary: 'Update, delete or add one engram entry.',
          jsDoc: '/** Mutate one engram entry. */',
        },
        {
          kind: 'method',
          name: 'tokenGuard',
          signature: 'async tokenGuard(request: TokenGuardRequest): Promise<TokenGuardResult>',
          summary: 'Read or change the outbound token guard, and inspect its latest measurements.',
          jsDoc: '/** Read or configure the outbound token guard. */',
        },
        {
          kind: 'method',
          name: 'archive',
          signature: 'async archive(request: ArchiveRequest): Promise<ArchiveResult>',
          summary: 'Archive older completed rounds into engram and replace them with one checkpoint summary.',
          jsDoc: '/** Archive old rounds and replace them with a checkpoint summary. */',
        },
        {
          kind: 'method',
          name: 'rules',
          signature: 'async rules(request: RulesRequest): Promise<RulesResult>',
          summary: 'Read or save the prompt rules injected into the system prompt.',
          jsDoc: '/** Read or save the system-prompt rules. */',
        },
        {
          kind: 'method',
          name: 'loopGuard',
          signature: 'async loopGuard(request: LoopGuardRequest): Promise<LoopGuardResult>',
          summary: 'Read or save the pure-thinking and tool-call repetition guard settings.',
          jsDoc: '/** Read or save the loop guard settings. */',
        },
        {
          kind: 'method',
          name: 'reSession',
          signature: 'async reSession(request: ReSessionRequest): Promise<ReSessionResult>',
          summary: 'Archive search/get/stats/remove, session search, settings and doctor for re-session.',
          jsDoc: '/** Archive/session search, settings and doctor. */',
        },
      ],
      types: [],
    }],
    events: [],
    objects: [],
  },
}

export default TYPERT
