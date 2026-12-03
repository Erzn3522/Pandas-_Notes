import { Plus, Trash2 } from 'lucide-react';
import type { ProfileKind } from '@/domain/models/types';
import { addProfile, deleteProfile, deleteTemplate, updateProfile } from '@/domain/operations/operations';
import { getDiagramOwner, formatDiagramPath } from '@/domain/hierarchy/hierarchy';
import { BUILTIN_PACKS } from '@/templates';
import { Button, Checkbox, Field, IconButton, ListEditor, Section, Select, TextArea, TextInput } from '@/components/ui';
import { editor, useEditor } from '@/state/store';
import { InspectorHeader, NavLink } from './shared';
import { selectAllConnections } from './Inspector';

const PROFILE_KINDS: ProfileKind[] = ['generic', 'simulation', 'hardware', 'replay', 'custom'];

/** Shown when nothing is selected: the current level and project-wide settings. */
export function ProjectInspector() {
  const project = useEditor((s) => s.project)!;
  const diagramId = useEditor((s) => s.currentDiagramId)!;
  const owner = getDiagramOwner(project, diagramId);
  const md = project.metadata;
  const set = (patch: Partial<typeof md>) =>
    editor().commit((d) => {
      Object.assign(d.metadata, patch);
    });
  const nodesHere = Object.values(project.nodes).filter((n) => n.diagramId === diagramId).length;
  const connsHere = Object.values(project.connections).filter((c) => c.diagramId === diagramId).length;
  return (
    <div>
      <InspectorHeader title={owner ? owner.name : md.name} subtitle={owner ? `Internal architecture · ${formatDiagramPath(project, diagramId)}` : 'Project'} />
      {owner && (
        <Section title="This level">
          <div className="text-[12px] text-muted">
            {nodesHere} component(s), {connsHere} connection(s). Public ports of <b>{owner.name}</b> are shown as boundary blocks; drag from a boundary block to an internal port to bind them.
          </div>
          <NavLink onClick={() => editor().navigateToNode(owner.id)}>Select “{owner.name}” at the parent level</NavLink>
        </Section>
      )}
      <Section title="Connections at this level">
        <Button size="sm" onClick={selectAllConnections}>
          Select all connections (to change route style)
        </Button>
      </Section>
      <Section title="Project">
        <Field label="Name">
          <TextInput value={md.name} onCommit={(v) => v.trim() && set({ name: v.trim() })} ariaLabel="Project name" />
        </Field>
        <Field label="Description (Markdown)">
          <TextArea value={md.description} onCommit={(v) => set({ description: v })} rows={4} ariaLabel="Project description" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Version">
            <TextInput value={md.version} onCommit={(v) => set({ version: v })} ariaLabel="Version" />
          </Field>
          <Field label="Document language">
            <TextInput value={md.language} onCommit={(v) => set({ language: v || 'en' })} ariaLabel="Language" />
          </Field>
        </div>
        <Field label="Author">
          <TextInput value={md.author} onCommit={(v) => set({ author: v })} ariaLabel="Author" />
        </Field>
        <div className="text-[11px] text-faint">
          Created {md.createdAt.slice(0, 10)} · Updated {md.updatedAt.slice(0, 16).replace('T', ' ')}
        </div>
      </Section>
      <Section title="Template packs">
        {BUILTIN_PACKS.map((pack) => (
          <Checkbox
            key={pack.id}
            checked={md.templatePacks.includes(pack.id)}
            label={pack.label}
            onChange={(v) => set({ templatePacks: v ? [...md.templatePacks, pack.id] : md.templatePacks.filter((x) => x !== pack.id) })}
          />
        ))}
        <div className="text-[11px] text-faint">Packs add component types, interface kinds and validation rules. Disabling a pack keeps existing data.</div>
      </Section>
      <Section
        title="Implementation profiles"
        count={Object.keys(project.profiles).length}
        actions={
          <IconButton label="Add profile" className="h-6 w-6" onClick={() => editor().commit((d) => addProfile(d, { name: 'New profile', kind: 'custom' }))}>
            <Plus size={13} />
          </IconButton>
        }
      >
        {Object.values(project.profiles).map((pr) => (
          <div key={pr.id} className="flex items-center gap-1">
            <TextInput value={pr.name} onCommit={(v) => editor().commit((d) => updateProfile(d, pr.id, { name: v }))} ariaLabel="Profile name" />
            <Select ariaLabel="Profile kind" className="w-[110px]" value={pr.kind} onChange={(v) => editor().commit((d) => updateProfile(d, pr.id, { kind: v }))} options={PROFILE_KINDS} />
            <IconButton
              label="Delete profile"
              onClick={() => window.confirm(`Delete profile “${pr.name}”? Components keep existing but lose this profile membership.`) && editor().commit((d) => deleteProfile(d, pr.id))}
            >
              <Trash2 size={13} />
            </IconButton>
          </div>
        ))}
        {Object.keys(project.profiles).length > 1 && (
          <Button size="sm" onClick={() => editor().setDialog('compare')}>
            Compare profiles…
          </Button>
        )}
      </Section>
      <Section title="Custom statuses & phases" defaultOpen={false}>
        <Field label="Additional implementation statuses">
          <ListEditor values={md.customStatuses} onChange={(v) => set({ customStatuses: v })} />
        </Field>
        <Field label="Additional phases">
          <ListEditor values={md.customPhases} onChange={(v) => set({ customPhases: v })} />
        </Field>
      </Section>
      {Object.keys(project.templates).length > 0 && (
        <Section title="Component templates" defaultOpen={false} count={Object.keys(project.templates).length}>
          {Object.values(project.templates).map((t) => (
            <div key={t.id} className="flex items-center gap-1 text-[12px]">
              <span className="flex-1 truncate">{t.name}</span>
              <IconButton label="Delete template" onClick={() => editor().commit((d) => deleteTemplate(d, t.id))}>
                <Trash2 size={12} />
              </IconButton>
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}
