import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  actorProfiles,
  type Actor,
  type Token,
  type Operation,
  type deploySchema,
  type operationInputSchema,
  type transferSchema,
} from '@starter/contracts';
import type { z } from 'zod';
import { parseUnits, formatUnits } from '../payments/amount.js';
import { PreviewAttempts } from '../preview/attempts.js';

type TokenRecord = Token & {
  issuer: string;
  readyAt: number;
  scenario: Operation['scenario'];
};
type OperationRecord = Operation & { readyAt: number; sender: Actor | null };
const activeStates = ['awaiting_quorum', 'ready', 'pending', 'unknown'];
/** Fixture-only issuer saga. Every supply/registry/pause change below is a labeled simulation, never on-chain evidence. */
export class IssuerService {
  private tokens = new Map<string, TokenRecord>();
  private operations = new Map<string, OperationRecord>();
  private attempts = new PreviewAttempts();
  constructor(private readonly now: () => number = Date.now) {}
  /** Projects only the actor's issuer resources; holder balances reveal no private authority or keys. */
  snapshot(actor: Actor) {
    this.reconcile();
    const tokens = [...this.tokens.values()].filter(
      (t) => t.issuer === actorProfiles[actor].scope,
    );
    return {
      actor,
      pending:
        tokens.some((t) => t.status === 'pending_deploy') ||
        [...this.operations.values()].some(
          (o) =>
            tokens.some((t) => t.id === o.tokenId) && o.state === 'pending',
        ),
      tokens: tokens.map((t) => this.projectToken(t)),
      operations: [...this.operations.values()]
        .filter((o) => tokens.some((t) => t.id === o.tokenId))
        .reverse()
        .map((o) => this.project(o)),
      adminSafe: 'preview:issuer-admin-safe' as const,
      owners: ['owner1', 'owner2', 'owner3'] as Actor[],
      threshold: 2 as const,
    };
  }
  /** Requires a pre-existing synthetic same-chain Safe. Confirmation and source verification remain separate. */
  deploy(actor: Actor, input: z.infer<typeof deploySchema>, key: string) {
    this.role(actor, ['admin']);
    if (input.adminSafe !== 'issuer-admin-safe')
      throw new BadRequestException(
        'The configured deployed admin Safe is required',
      );
    const id = this.attempts.run(
      actor,
      key,
      JSON.stringify(['deploy', input]),
      () => {
        if (
          [...this.tokens.values()].some(
            (t) => t.issuer === actorProfiles[actor].scope,
          )
        )
          throw new ConflictException(
            'This preview supports one token per issuer run',
          );
        const id = randomUUID();
        this.tokens.set(id, {
          id,
          name: input.name,
          symbol: input.symbol,
          decimals: input.decimals,
          status: 'pending_deploy',
          address: null,
          safe: 'preview:issuer-admin-safe',
          network: 'Preview network',
          supply: formatUnits(0n, input.decimals),
          allowlist: [],
          paused: false,
          nonce: 0,
          sourceVerification: 'not_applicable_in_preview',
          balances: {
            alice: formatUnits(0n, input.decimals),
            bob: formatUnits(0n, input.decimals),
          },
          issuer: actorProfiles[actor].scope,
          readyAt: this.now() + 500,
          scenario: input.scenario,
        });
        return id;
      },
    );
    return this.token(actor, id);
  }
  /** Freezes a permitted mint/registry/pause intent and serializes unresolved operations per token. */
  prepare(
    actor: Actor,
    tokenId: string,
    input: z.infer<typeof operationInputSchema>,
    key: string,
  ) {
    this.role(actor, input.kind === 'mint' ? ['operator', 'admin'] : ['admin']);
    const token = this.recordToken(actor, tokenId);
    this.active(token);
    const id = this.attempts.run(
      actor,
      key,
      JSON.stringify(['prepare', tokenId, input]),
      () => {
        this.free(tokenId);
        if (input.kind === 'mint') {
          const amount = this.units(input.amount, token.decimals);
          if (token.paused || !token.allowlist.includes(input.recipient))
            throw new ConflictException(
              'Token must be unpaused and recipient allowlisted',
            );
          if (
            this.readUnits(token.supply, token.decimals) + amount >
            1_000_000n * 10n ** BigInt(token.decimals)
          )
            throw new BadRequestException('Demo supply cap exceeded');
        }
        const id = randomUUID(),
          expiresAt = this.now() + 300_000;
        const body = {
          id,
          tokenId,
          kind: input.kind,
          recipient: input.kind === 'pause' ? null : input.recipient,
          amount:
            input.kind === 'mint'
              ? formatUnits(
                  this.units(input.amount, token.decimals),
                  token.decimals,
                )
              : null,
          allowed: input.kind === 'registry' ? input.allowed : null,
          paused: input.kind === 'pause' ? input.paused : null,
          nonce: token.nonce,
          expiresAt,
          scenario: input.scenario,
        };
        const digest = createHash('sha256')
          .update(JSON.stringify([token.safe, token.network, body]))
          .digest('hex');
        this.operations.set(id, {
          ...body,
          digest,
          simulatedApprovals: [],
          state: 'awaiting_quorum',
          readyAt: 0,
          sender: null,
        });
        return id;
      },
    );
    return this.operation(actor, id);
  }
  /** One explicit fixture owner may add only its own approval over the unchanged review. */
  approve(actor: Actor, id: string, digest: string) {
    this.role(actor, ['signer']);
    const op = this.recordOperation(actor, id);
    this.fresh(op);
    if (op.digest !== digest)
      throw new ConflictException('Reviewed intent changed');
    if (!['awaiting_quorum', 'ready'].includes(op.state))
      throw new ConflictException('Operation is not accepting approvals');
    if (!['owner1', 'owner2', 'owner3'].includes(actor))
      throw new ForbiddenException('Current owner required');
    if (!op.simulatedApprovals.includes(actor))
      op.simulatedApprovals.push(actor);
    if (op.simulatedApprovals.length >= 2) op.state = 'ready';
    return this.project(op);
  }
  /** Two distinct simulated owners permit a pending fixture submission, never immediate confirmed supply. */
  submit(actor: Actor, id: string, digest: string, key: string) {
    const op = this.recordOperation(actor, id);
    this.role(actor, op.kind === 'mint' ? ['operator', 'admin'] : ['admin']);
    this.attempts.run(actor, key, `submit:${id}:${digest}`, () => {
      this.fresh(op);
      if (op.digest !== digest)
        throw new ConflictException('Reviewed intent changed');
      if (op.state !== 'ready' || new Set(op.simulatedApprovals).size < 2)
        throw new ConflictException('Two independent owner approvals required');
      op.state = 'pending';
      op.readyAt = this.now() + 500;
      return id;
    });
    return this.project(op);
  }
  /** A holder can simulate spending only its own fixture balance; issuer staff cannot spend Alice's funds. */
  transfer(
    actor: Actor,
    tokenId: string,
    input: z.infer<typeof transferSchema>,
    key: string,
  ) {
    this.role(actor, ['holder']);
    const token = this.recordToken(actor, tokenId);
    this.active(token);
    const amount = this.units(input.amount, token.decimals);
    const id = this.attempts.run(
      actor,
      key,
      JSON.stringify(['transfer', tokenId, input]),
      () => {
        this.free(tokenId);
        if (
          token.paused ||
          !token.allowlist.includes(actor as 'alice' | 'bob') ||
          !token.allowlist.includes(input.recipient as 'alice' | 'bob')
        )
          throw new ConflictException(
            'Transfer restricted by confirmed fixture registry or pause state',
          );
        if (actor === input.recipient)
          throw new BadRequestException('Choose another recipient');
        if (
          this.readUnits(token.balances[actor] ?? '0', token.decimals) < amount
        )
          throw new BadRequestException('Insufficient holder balance');
        const id = randomUUID();
        this.operations.set(id, {
          id,
          tokenId,
          kind: 'transfer',
          recipient: input.recipient,
          amount: formatUnits(amount, token.decimals),
          allowed: null,
          paused: null,
          nonce: token.nonce,
          digest: createHash('sha256')
            .update(JSON.stringify([actor, tokenId, input, token.nonce]))
            .digest('hex'),
          expiresAt: this.now() + 300_000,
          simulatedApprovals: [],
          state: 'pending',
          scenario: 'confirmed',
          readyAt: this.now() + 500,
          sender: actor,
        });
        return id;
      },
    );
    return this.operation(actor, id);
  }
  /** Invalidates old reviews without a live mutation; in-flight/unknown work must be reconciled first. */
  advanceNonce(actor: Actor, tokenId: string) {
    this.role(actor, ['admin']);
    const token = this.recordToken(actor, tokenId);
    if (
      [...this.operations.values()].some(
        (o) =>
          o.tokenId === tokenId && ['pending', 'unknown'].includes(o.state),
      )
    )
      throw new ConflictException('Resolve in-flight operation first');
    token.nonce++;
    for (const o of this.operations.values())
      if (
        o.tokenId === tokenId &&
        ['ready', 'awaiting_quorum'].includes(o.state)
      )
        o.state = 'stale';
  }
  /** Token IDs are locators and never bypass issuer membership. */
  token(actor: Actor, id: string) {
    this.reconcile();
    return this.projectToken(this.recordToken(actor, id));
  }
  /** Rechecks issuer scope before returning an immutable public operation projection. */
  operation(actor: Actor, id: string) {
    this.reconcile();
    return this.project(this.recordOperation(actor, id));
  }
  private reconcile() {
    for (const token of this.tokens.values())
      if (token.status === 'pending_deploy' && token.readyAt <= this.now()) {
        token.status =
          token.scenario === 'confirmed' ? 'active' : token.scenario;
        if (token.status === 'active')
          token.address = `preview:token:${token.id}`;
      }
    for (const op of this.operations.values()) {
      if (op.state !== 'pending' || op.readyAt > this.now()) continue;
      const token = this.tokens.get(op.tokenId)!;
      if (op.nonce !== token.nonce) {
        op.state = 'stale';
        continue;
      }
      op.state = op.scenario;
      if (op.state !== 'confirmed') continue;
      if (op.kind === 'mint') {
        if (
          token.paused ||
          !token.allowlist.includes(op.recipient as 'alice' | 'bob')
        ) {
          op.state = 'failed';
          continue;
        }
        const units = this.units(op.amount!, token.decimals);
        token.supply = formatUnits(
          this.readUnits(token.supply, token.decimals) + units,
          token.decimals,
        );
        token.balances[op.recipient!] = formatUnits(
          this.readUnits(token.balances[op.recipient!] ?? '0', token.decimals) +
            units,
          token.decimals,
        );
      }
      if (op.kind === 'registry') {
        const recipient = op.recipient as 'alice' | 'bob';
        token.allowlist = op.allowed
          ? [...new Set([...token.allowlist, recipient])]
          : token.allowlist.filter((a) => a !== recipient);
      }
      if (op.kind === 'pause') token.paused = op.paused!;
      if (op.kind === 'transfer') {
        const units = this.units(op.amount!, token.decimals);
        if (
          token.paused ||
          !token.allowlist.includes(op.recipient as 'alice' | 'bob')
        ) {
          op.state = 'failed';
          continue;
        }
        token.balances[op.sender!] = formatUnits(
          this.readUnits(token.balances[op.sender!]!, token.decimals) - units,
          token.decimals,
        );
        token.balances[op.recipient!] = formatUnits(
          this.readUnits(token.balances[op.recipient!] ?? '0', token.decimals) +
            units,
          token.decimals,
        );
      }
      token.nonce++;
    }
  }
  private fresh(op: OperationRecord) {
    const t = this.tokens.get(op.tokenId)!;
    if (op.nonce !== t.nonce || op.expiresAt <= this.now()) {
      op.state = 'stale';
      throw new ConflictException(
        'Nonce or review expiry changed; prepare a new operation',
      );
    }
  }
  private free(id: string) {
    if (
      [...this.operations.values()].some(
        (o) => o.tokenId === id && activeStates.includes(o.state),
      )
    )
      throw new ConflictException(
        'Reconcile the existing token operation before preparing another',
      );
  }
  private active(token: TokenRecord) {
    if (token.status !== 'active')
      throw new ConflictException('Wait for confirmed deployment activation');
  }
  private role(actor: Actor, roles: string[]) {
    if (!roles.includes(actorProfiles[actor].role))
      throw new ForbiddenException('Role does not permit this operation');
  }
  private recordToken(actor: Actor, id: string) {
    this.reconcile();
    const token = this.tokens.get(id);
    if (!token || token.issuer !== actorProfiles[actor].scope)
      throw new NotFoundException('Token not found');
    return token;
  }
  private recordOperation(actor: Actor, id: string) {
    const op = this.operations.get(id);
    if (!op) throw new NotFoundException('Operation not found');
    this.recordToken(actor, op.tokenId);
    return op;
  }
  private units(value: string, decimals: number) {
    try {
      return parseUnits(value, decimals);
    } catch {
      throw new BadRequestException(
        'Amount is invalid or exceeds token precision',
      );
    }
  }
  private readUnits(value: string, decimals: number) {
    return /^0(?:\.0+)?$/.test(value) ? 0n : this.units(value, decimals);
  }
  private project({
    readyAt: _readyAt,
    sender: _sender,
    ...safe
  }: OperationRecord): Operation {
    return structuredClone(safe);
  }
  private projectToken({
    issuer: _issuer,
    readyAt: _readyAt,
    scenario: _scenario,
    ...safe
  }: TokenRecord): Token {
    return structuredClone(safe);
  }
}
