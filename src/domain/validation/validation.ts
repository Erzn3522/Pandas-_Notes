import type { ArchitectureProject, Id } from '../models/types';
import { checkInvariants } from '../graph/invariants';
import { getInterfaceKind, hasNodeType } from '../registry/registry';
import { unresolvedBoundaryPorts } from '../interfaces/resolution';

export type Severity = 'error' | 'warning' | 'info';
export type TargetKind = 'node' | 'port' | 'connection' | 'binding' | 'interface' | 'diagram' | 'tf' | 'parameter' | 'project';

export interface ValidationIssue {
  /** Stable key (rule + entity) so the UI can track issues across runs. */
  key: string;
  severity: Severity;
  rule: string;
  message: string;
  target: { kind: TargetKind; id: Id };
}

export interface ValidationRule {
  id: string;
  /** Template pack the rule belongs to; rules of disabled packs are skipped. */
  pack: string;
  description: string;
  run(p: ArchitectureProject, report: (issue: Omit<ValidationIssue, 'key' | 'rule'>) => void): void;
}

const rules: ValidationRule[] = [];
export function registerValidationRule(rule: ValidationRule): void {
  if (!rules.some((r) => r.id === rule.id)) rules.push(rule);
}
export function listValidationRules(): ValidationRule[] {
  return [...rules];
}

/** Validation never blocks editing — it reports. Unfinished architectures are expected. */
export function validateProject(p: ArchitectureProject): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const packs = new Set(['core', ...p.metadata.templatePacks]);
  for (const rule of rules) {
    if (!packs.has(rule.pack)) continue;
    rule.run(p, (i) => out.push({ ...i, rule: rule.id, key: `${rule.id}:${i.target.kind}:${i.target.id}:${out.length}` }));
  }
  const rank = { error: 0, warning: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.rule.localeCompare(b.rule) || a.message.localeCompare(b.message));
}

const isTbd = (tags: string[]) => tags.some((t) => t.toLowerCase() === 'tbd' || t.toLowerCase() === 'external');

// ───────────────────────────── Core rules ─────────────────────────────

registerValidationRule({
  id: 'core.references',
  pack: 'core',
  description: 'Missing node, port, diagram, interface and profile references; hierarchy cycles.',
  run(p, report) {
    for (const issue of checkInvariants(p)) {
      const kind: TargetKind = issue.code.startsWith('node')
        ? 'node'
        : issue.code.startsWith('port')
          ? 'port'
          : issue.code.startsWith('connection')
            ? 'connection'
            : issue.code.startsWith('binding')
              ? 'binding'
              : issue.code.startsWith('parameter')
                ? 'parameter'
                : 'diagram';
      report({ severity: 'error', message: issue.message, target: { kind, id: issue.entityId } });
    }
  },
});

registerValidationRule({
  id: 'core.connections',
  pack: 'core',
  description: 'Connections must link ports carrying the same interface in a valid direction.',
  run(p, report) {
    for (const c of Object.values(p.connections)) {
      const s = p.ports[c.sourcePortId];
      const t = p.ports[c.targetPortId];
      if (!s || !t) continue;
      if (s.direction === 'in' && t.direction === 'in')
        report({ severity: 'error', message: `Connection ${s.name} → ${t.name} links two inputs.`, target: { kind: 'connection', id: c.id } });
      else if (s.direction === 'out' && t.direction === 'out')
        report({ severity: 'error', message: `Connection ${s.name} → ${t.name} links two outputs.`, target: { kind: 'connection', id: c.id } });
      if (s.interfaceId && t.interfaceId && s.interfaceId !== t.interfaceId) {
        const a = p.interfaces[s.interfaceId];
        const b = p.interfaces[t.interfaceId];
        report({
          severity: 'error',
          message: `Incompatible interfaces: "${a?.name ?? '?'}" is connected to "${b?.name ?? '?'}".`,
          target: { kind: 'connection', id: c.id },
        });
      } else if (c.interfaceId && s.interfaceId && c.interfaceId !== s.interfaceId) {
        report({ severity: 'warning', message: 'Connection interface differs from its port interfaces.', target: { kind: 'connection', id: c.id } });
      }
      if (!c.interfaceId) report({ severity: 'warning', message: `Connection ${s.name} → ${t.name} has no logical interface.`, target: { kind: 'connection', id: c.id } });
    }
  },
});

registerValidationRule({
  id: 'core.boundary',
  pack: 'core',
  description: 'Public ports of decomposed subsystems should be bound to internal components.',
  run(p, report) {
    for (const n of Object.values(p.nodes)) {
      for (const port of unresolvedBoundaryPorts(p, n.id)) {
        report({
          severity: 'warning',
          message: `Unresolved boundary port: "${n.name}.${port.name}" is not bound to any internal component.`,
          target: { kind: 'port', id: port.id },
        });
      }
    }
    for (const b of Object.values(p.boundaryBindings)) {
      const bp = p.ports[b.boundaryPortId];
      const ip = p.ports[b.innerPortId];
      if (bp?.interfaceId && ip?.interfaceId && bp.interfaceId !== ip.interfaceId)
        report({
          severity: 'error',
          message: `Boundary binding joins different interfaces ("${p.interfaces[bp.interfaceId]?.name}" ↔ "${p.interfaces[ip.interfaceId]?.name}").`,
          target: { kind: 'binding', id: b.id },
        });
      if (bp && ip && bp.direction !== 'inout' && ip.direction !== 'inout' && bp.direction !== ip.direction)
        report({ severity: 'error', message: `Boundary binding direction mismatch (${bp.name}: ${bp.direction}, ${ip.name}: ${ip.direction}).`, target: { kind: 'binding', id: b.id } });
    }
  },
});

registerValidationRule({
  id: 'core.interfaces',
  pack: 'core',
  description: 'Interface definitions must be unique and of known kinds.',
  run(p, report) {
    const byName = new Map<string, Id[]>();
    for (const i of Object.values(p.interfaces)) byName.set(i.name, [...(byName.get(i.name) ?? []), i.id]);
    for (const [name, ids] of byName)
      if (ids.length > 1) {
        const types = new Set(ids.map((id) => p.interfaces[id].dataType).filter(Boolean));
        report({
          severity: 'error',
          message: `Duplicate interface definitions named "${name}" (${ids.length})${types.size > 1 ? ` with conflicting types: ${[...types].join(', ')}` : ''}. Merge them.`,
          target: { kind: 'interface', id: ids[0] },
        });
      }
    const used = new Set(Object.values(p.ports).map((x) => x.interfaceId));
    for (const i of Object.values(p.interfaces)) {
      if (!used.has(i.id)) report({ severity: 'info', message: `Interface "${i.name}" is defined but not used by any port.`, target: { kind: 'interface', id: i.id } });
      if (getInterfaceKind(i.kind).id === 'unknown' || getInterfaceKind(i.kind).pack === 'core')
        report({ severity: 'warning', message: `Interface "${i.name}" has unregistered kind "${i.kind}".`, target: { kind: 'interface', id: i.id } });
    }
  },
});

registerValidationRule({
  id: 'core.nodes',
  pack: 'core',
  description: 'Node types must be registered; TBD items are listed as open questions.',
  run(p, report) {
    for (const n of Object.values(p.nodes)) {
      if (!hasNodeType(n.type)) report({ severity: 'warning', message: `"${n.name}" uses unregistered node type "${n.type}" (data preserved).`, target: { kind: 'node', id: n.id } });
      if (n.childDiagramId && !p.diagrams[n.childDiagramId]) continue;
    }
    for (const prm of Object.values(p.parameters))
      if (prm.tbd) report({ severity: 'info', message: `Parameter "${prm.name}" of "${p.nodes[prm.ownerNodeId]?.name ?? '?'}" is TBD.`, target: { kind: 'parameter', id: prm.id } });
  },
});

registerValidationRule({
  id: 'core.profiles',
  pack: 'core',
  description: 'Interfaces consumed in a profile should have a producer in that profile.',
  run(p, report) {
    const profiles = Object.values(p.profiles);
    if (!profiles.length) return;
    const delegating = new Set(Object.values(p.boundaryBindings).map((x) => x.boundaryPortId));
    // Lazy import avoided: inline activity check to keep this module dependency-light.
    const activeCache = new Map<Id, Set<Id>>();
    const active = (profId: Id) => {
      if (!activeCache.has(profId)) {
        const set = new Set<Id>();
        for (const n of Object.values(p.nodes)) {
          let ok = n.profileIds.length === 0 || n.profileIds.includes(profId);
          let dia = p.diagrams[n.diagramId];
          const seen = new Set<Id>();
          while (ok && dia?.ownerNodeId && !seen.has(dia.id)) {
            seen.add(dia.id);
            const owner = p.nodes[dia.ownerNodeId];
            if (!owner) break;
            ok = owner.profileIds.length === 0 || owner.profileIds.includes(profId);
            dia = p.diagrams[owner.diagramId];
          }
          if (ok) set.add(n.id);
        }
        activeCache.set(profId, set);
      }
      return activeCache.get(profId)!;
    };
    for (const i of Object.values(p.interfaces)) {
      if (isTbd(i.tags)) continue;
      const leaves = Object.values(p.ports).filter((x) => x.interfaceId === i.id && !delegating.has(x.id));
      if (!leaves.some((x) => x.direction !== 'in')) continue; // missing producers reported elsewhere
      for (const prof of profiles) {
        const act = active(prof.id);
        const consumers = leaves.filter((x) => x.direction !== 'out' && act.has(x.nodeId));
        const producers = leaves.filter((x) => x.direction !== 'in' && act.has(x.nodeId));
        if (consumers.length && !producers.length)
          report({
            severity: 'warning',
            message: `"${i.name}" is consumed in profile "${prof.name}" but has no producer in that profile.`,
            target: { kind: 'interface', id: i.id },
          });
      }
    }
  },
});
