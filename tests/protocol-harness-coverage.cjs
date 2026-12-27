'use strict';
// Metadata only. This file registers no tests and performs no I/O.
// Runner results, not this map, determine whether a case actually passed.
module.exports={
  status:'AUTHORED_NOT_RUN_BY_AUTHOR',
  files:[
    'frontend-protocol-helper.test.cjs','frontend-protocol-pages.test.cjs',
    'frontend-protocol-focus.test.cjs','frontend-protocol-result.test.cjs','frontend-protocol-identity.test.cjs'
  ],
  harness:'protocol-harness.cjs',
  method:'Actual candidate CommonJS modules and Page definitions authored for VM execution; identity/recovery/request/storage/PixelStore/persistence and result flow methods remain real. Parent execution evidence decides pass/fail.',
  mocked:['wx.request callback transport and response bodies','native secure entropy via deterministic synthetic ArrayBuffer','native renderer/export/scheduler','profile-complete UI','navigation/toast/modal','in-memory wx storage failures','timers queued without wall-clock execution'],
  notClaimed:['server authentication','backend DTO behavior','SQL affected rows','capacity count','uniqueness or concurrent transaction serialization','rollback/commit uncertainty semantics','MySQL/InnoDB','native mini-program process kill/storage behavior','phone UI acceptance'],
  ownership:{productFilesWritten:false,legacyTestsChanged:'Only current r2 fixture fields/receipt identity and SOURCE_URL_NOT_SUPPORTED contract adapted; previous assertions retained.',testExecution:'ROOT_ONLY'},
  identityAndSourceCoverage:{
    'IDENTITY-01..03':'Pending v2 server identity, precise owner key, immutable legacy pending and complete receipt identity for success/rejection.',
    'IDENTITY-04..12':'Actual account identity/profile/recovery modules, untrusted persisted metadata, invalid identity/unsafe ID, stale login/profile callback, token renewal, same-token identity epoch, header mismatch before dispatch.',
    'IDENTITY-13..19':'Actual draw Page frozen POST/lookup/replay header, same uid recreated identity isolation, sameidentity renewed token recovery, late/wrong ACK, noidentity/no-login canvas retention, id-only backup quarantine.',
    'IDENTITY-20..24':'Actual result helper identity headers, renewed token recovery, account slot isolation, stale/wrong ACK preservation.',
    'SOURCE-01..02':'Actual command and draw create sourceURL refusal, understandable reason and preserved pixels/source/recovery; no POST/pending/success.',
    'SOURCE-03..05':'Actual result Page history/draft dedicated route, sourceUrl/originalUrl refusal with pixel preservation, missing-record result-to-draw source retention.'
  },
  mapping:{
    B01:'Client sends same-ID V2 overwrite while fixture says capacity 10/10; backend capacity invariant requires separate D/H.',
    B02:'Bound revision REJECTED preserves local edits and baseline; two-transaction race not simulated as proof.',
    B04:'Actual handoff retains displayed revision; update never GETs a replacement baseline.',
    B06:'Actual focus load/start/progress carry displayed revision and preserve marks after conflict fixtures.',
    B07:'Legacy detail never fabricates revision; backend revision-0 exception needs D/H.',
    B09:'V2 body excludes name, signature separated from display name; backend field interleaving needs D/H.',
    B11:'Helper rejects trusted provenance rather than stripping it.',
    B16:'Exact decimal revision increment and overflow validation only; rollback needs D/H.',
    I01:'Rapid clicks keep one pending, same-key retry; no claim of server uniqueness.',
    I02:'Independent full-field hash and mismatched variant receipt rejection preserve original pending.',
    I05:'Stored success fixture resolves pending at full-capacity hint without POST.',
    I06:'Bound capacity rejection ends original intent; only explicit new save creates new key.',
    I07:'Lost callback leaves frozen pending; original snapshot replays.',
    I10:'NOT_FOUND permits only original-key/original-body POST.',
    I11:'Update receipt requires original target and exact submitted revision+1.',
    I13:'Historical unavailable receipt never rebinds or recreates resource.',
    I15:'Owner-scoped pending and late owner-change callbacks remain isolated.',
    I16:'Native entropy usage/format and independent SHA-256/framing checks.',
    I17:'UTF-8 framing, outer order and null normalization, inner JSON byte sensitivity.',
    I18:'Trusted provenance and unresolved non-empty source URL fail closed before normal create.',
    C01:'Rejected or silently dropped durable writes / missing entropy prevent POST.',
    C02:'A/B preservation while waiting capability, entropy, response and pending replay.',
    C03:'Wrong IDs/keys/protocol/operation/hash/version/terminal and truncated rejection preserve pending.',
    C04:'Real recovery method, owner and document-generation guards, focus progress retention.',
    C05:'First-dispatch 401 vs previous-UNKNOWN retry 401; other-channel marker preserved; 500/cancel unknown.',
    C06:'Legacy attempt-only unknown cannot become new keyed create.',
    C07:'Legacy confirmed BOX without revision cannot fetch a new version to authorize old content.',
    C08:'Unsupported capability/hash/protocol/legacy pending are not silently downgraded; retry preserves old namespace.',
    C09:'Cloud background projection requires consent and retains background in local recovery; helper rejects implicit loss.',
    M03:'Exact capability checks and legacy revision omission tested at JS layer only.'
  },
  untestedAtClientLayer:['B03','B05','B08','B10','B12','B13','B14','B15','I03','I04','I08','I09','I12','I14','M01','M02','M04','M05','M06','M07']
};
