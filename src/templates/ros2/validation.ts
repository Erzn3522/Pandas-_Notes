import { registerValidationRule } from '@/domain/validation/validation';
import type { ArchitectureProject, Id } from '@/domain/models/types';
import { getInterfaceUsage } from '@/domain/interfaces/resolution';

/** ROS 2-specific validation rules (registered only when the ros2 pack is enabled for a project). */

const ROS_NAME = /^[~/]?[A-Za-z_{][A-Za-z0-9_{}~]*(\/[A-Za-z_{][A-Za-z0-9_{}~]*)*$/;
const isExternalOrTbd = (tags: string[]) => tags.some((t) => ['tbd', 'external'].includes(t.toLowerCase()));

export interface TfGraphInfo {
  frames: string[];
  parentOf: Map<string, string[]>;
  cycles: string[][];
}

export function analyzeTf(p: ArchitectureProject): TfGraphInfo {
  const parentOf = new Map<string, string[]>();
  const frames = new Set<string>();
  for (const tf of Object.values(p.tfRelations)) {
    frames.add(tf.parentFrame);
    frames.add(tf.childFrame);
    parentOf.set(tf.childFrame, [...(parentOf.get(tf.childFrame) ?? []), tf.parentFrame]);
  }
  const cycles: string[][] = [];
  const reported = new Set<string>();
  for (const start of frames) {
    const path: string[] = [];
    const walk = (f: string, seen: Set<string>) => {
      if (seen.has(f)) {
        const idx = path.indexOf(f);
        const cyc = path.slice(idx);
        const key = [...cyc].sort().join('|');
        if (!reported.has(key)) {
          reported.add(key);
          cycles.push(cyc);
        }
        return;
      }
      seen.add(f);
      path.push(f);
      for (const parent of parentOf.get(f) ?? []) walk(parent, new Set(seen));
      path.pop();
    };
    walk(start, new Set());
  }
  return { frames: [...frames].sort(), parentOf, cycles };
}

export function registerRos2Validation(): void {
  registerValidationRule({
    id: 'ros2.names',
    pack: 'ros2',
    description: 'Topic, service and action names must be valid ROS 2 names and have a type.',
    run(p, report) {
      for (const i of Object.values(p.interfaces)) {
        if (!['topic', 'service', 'action'].includes(i.kind)) continue;
        if (!ROS_NAME.test(i.name)) report({ severity: 'warning', message: `"${i.name}" is not a valid ROS 2 ${i.kind} name.`, target: { kind: 'interface', id: i.id } });
        if (!i.dataType) report({ severity: 'warning', message: `${i.kind} "${i.name}" has no ${i.kind === 'topic' ? 'message' : i.kind} type.`, target: { kind: 'interface', id: i.id } });
      }
    },
  });

  registerValidationRule({
    id: 'ros2.endpoints',
    pack: 'ros2',
    description: 'Topics need publishers and subscribers; services and actions need exactly one server.',
    run(p, report) {
      for (const i of Object.values(p.interfaces)) {
        if (!['topic', 'service', 'action'].includes(i.kind)) continue;
        const u = getInterfaceUsage(p, i.id);
        if (!u || !u.ports.length) continue;
        const ext = isExternalOrTbd(i.tags);
        if (i.kind === 'topic') {
          if (!u.producers.length) report({ severity: ext ? 'info' : 'warning', message: `Topic "${i.name}" has no publisher.`, target: { kind: 'interface', id: i.id } });
          if (!u.consumers.length) report({ severity: ext ? 'info' : 'warning', message: `Topic "${i.name}" has no subscriber.`, target: { kind: 'interface', id: i.id } });
        } else {
          const label = i.kind === 'service' ? 'service server' : 'action server';
          if (!u.producers.length) report({ severity: ext ? 'info' : 'warning', message: `${i.kind === 'service' ? 'Service' : 'Action'} "${i.name}" has no ${label}.`, target: { kind: 'interface', id: i.id } });
          const serverNodes = new Set(u.producers.map((x) => x.nodeId));
          if (serverNodes.size > 1) {
            // Multiple servers may be intentional across implementation profiles (sim vs real).
            const nodes = [...serverNodes].map((id) => p.nodes[id]);
            const overlapping = nodes.some((a, ai) =>
              nodes.some((b, bi) => bi > ai && (a.profileIds.length === 0 || b.profileIds.length === 0 || a.profileIds.some((x) => b.profileIds.includes(x)))),
            );
            if (overlapping)
              report({ severity: 'error', message: `"${i.name}" has ${serverNodes.size} ${label}s in the same profile; ROS 2 expects one.`, target: { kind: 'interface', id: i.id } });
          }
        }
      }
    },
  });

  registerValidationRule({
    id: 'ros2.qos',
    pack: 'ros2',
    description: 'Detect incompatible QoS between publisher offer and subscriber request.',
    run(p, report) {
      for (const c of Object.values(p.connections)) {
        const i = c.interfaceId ? p.interfaces[c.interfaceId] : undefined;
        if (!i || i.kind !== 'topic') continue;
        const offeredRel = i.fields.reliability;
        const offeredDur = i.fields.durability;
        const reqRel = c.metadata.requestedReliability;
        const reqDur = c.metadata.requestedDurability;
        if (offeredRel === 'best_effort' && reqRel === 'reliable')
          report({ severity: 'error', message: `QoS incompatible on "${i.name}": subscriber requests reliable, publisher offers best_effort.`, target: { kind: 'connection', id: c.id } });
        if (offeredDur === 'volatile' && reqDur === 'transient_local')
          report({ severity: 'error', message: `QoS incompatible on "${i.name}": subscriber requests transient_local, publisher offers volatile.`, target: { kind: 'connection', id: c.id } });
      }
      for (const i of Object.values(p.interfaces)) {
        if (i.kind !== 'topic') continue;
        if (i.fields.history === 'keep_all' && i.fields.depth) report({ severity: 'info', message: `"${i.name}": queue depth is ignored with keep_all history.`, target: { kind: 'interface', id: i.id } });
      }
    },
  });

  registerValidationRule({
    id: 'ros2.tf',
    pack: 'ros2',
    description: 'TF tree: single parent per frame, single dynamic publisher, no cycles, resolvable frame references.',
    run(p, report) {
      const tfs = Object.values(p.tfRelations);
      const byChild = new Map<string, typeof tfs>();
      for (const tf of tfs) byChild.set(tf.childFrame, [...(byChild.get(tf.childFrame) ?? []), tf]);
      for (const [child, rels] of byChild) {
        const parents = new Set(rels.map((r) => r.parentFrame));
        if (parents.size > 1)
          report({ severity: 'error', message: `Frame "${child}" has multiple parents (${[...parents].join(', ')}). A TF tree allows one parent per frame.`, target: { kind: 'tf', id: rels[0].id } });
        const dynamicPublishers = new Set(rels.filter((r) => !r.isStatic).map((r) => r.publisherNodeId ?? '?'));
        if (dynamicPublishers.size > 1)
          report({ severity: 'error', message: `Conflicting dynamic TF publishers for "${child}".`, target: { kind: 'tf', id: rels[0].id } });
        for (const r of rels)
          if (!r.isStatic && !r.publisherNodeId)
            report({ severity: 'warning', message: `Dynamic transform ${r.parentFrame} → ${r.childFrame} has no responsible publisher.`, target: { kind: 'tf', id: r.id } });
      }
      const info = analyzeTf(p);
      for (const cyc of info.cycles) {
        const rel = tfs.find((t) => cyc.includes(t.childFrame));
        report({ severity: 'error', message: `Cyclic TF relationship: ${cyc.join(' → ')}.`, target: { kind: 'tf', id: rel?.id ?? 'tf' } });
      }
      if (!tfs.length) return;
      const known = new Set(info.frames);
      const check = (frame: string, kind: 'node' | 'interface', id: Id, where: string) => {
        const f = frame.trim();
        if (f && !f.toUpperCase().includes('TBD') && !known.has(f))
          report({ severity: 'warning', message: `Unresolved coordinate frame "${f}" referenced by ${where}.`, target: { kind, id } });
      };
      for (const i of Object.values(p.interfaces)) if (typeof i.fields.frame === 'string') check(i.fields.frame, 'interface', i.id, `"${i.name}"`);
      for (const n of Object.values(p.nodes)) {
        const deps = n.fields.tfDependencies;
        if (Array.isArray(deps))
          for (const dep of deps)
            for (const f of dep.split(/→|->/).map((s) => s.trim())) check(f, 'node', n.id, `"${n.name}" TF dependencies`);
      }
    },
  });
}

registerRos2Validation();
