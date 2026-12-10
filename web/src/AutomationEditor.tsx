import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
	UNIT_MINUTES,
	endsRuns,
	toSpec,
	withTriggerRole,
	type ConditionDraft,
	type Draft,
	type StepDraft,
	type TriggerKind,
	type WaitUnit,
} from './automationDraft.ts';
import {
	saveAutomation,
	saveProblemText,
	type AutomationSpec,
	type AutomationsPage,
	type ChannelChoice,
	type RoleChoice,
	type SaveProblem,
} from './automations.ts';

const TRIGGERS: { kind: TriggerKind; label: string }[] = [
	{ kind: 'member_joined', label: 'A member joins (once past the rules screening)' },
	{ kind: 'role_gained', label: 'A member gets a role' },
	{ kind: 'role_lost', label: 'A member loses a role' },
];

const CONDITION_KINDS: { kind: ConditionDraft['kind']; label: string }[] = [
	{ kind: 'has_any', label: 'They have any of these roles' },
	{ kind: 'has_all', label: 'They have all of these roles' },
	{ kind: 'lacks', label: 'They have none of these roles' },
	{ kind: 'not_bot', label: "They're not a bot" },
	{ kind: 'is_bot', label: "They're a bot" },
];

const UNITS: WaitUnit[] = ['minutes', 'hours', 'days'];

function withKind(condition: ConditionDraft, kind: ConditionDraft['kind']): ConditionDraft {
	if (kind === 'is_bot' || kind === 'not_bot') return { kind };
	return { kind, roleIds: 'roleIds' in condition ? condition.roleIds : [] };
}

function RoleChecklist({
	roles,
	selected,
	onChange,
	legend,
}: {
	roles: readonly RoleChoice[];
	selected: readonly string[];
	onChange: (ids: string[]) => void;
	legend: string;
}) {
	return (
		<fieldset>
			<legend>{legend}</legend>
			<ul className="choices">
				{roles.map((role) => (
					<li key={role.id}>
						<label>
							<input
								type="checkbox"
								checked={selected.includes(role.id)}
								onChange={(event) =>
									onChange(event.target.checked ? [...selected, role.id] : selected.filter((id) => id !== role.id))
								}
							/>{' '}
							{role.name}
						</label>
					</li>
				))}
			</ul>
		</fieldset>
	);
}

function ConditionFields({
	condition,
	roles,
	onChange,
	label,
}: {
	condition: ConditionDraft;
	roles: readonly RoleChoice[];
	onChange: (next: ConditionDraft) => void;
	label: string;
}) {
	return (
		<>
			<label>
				{label}{' '}
				<select
					value={condition.kind}
					onChange={(event) => onChange(withKind(condition, event.target.value as ConditionDraft['kind']))}
				>
					{CONDITION_KINDS.map(({ kind, label: text }) => (
						<option key={kind} value={kind}>
							{text}
						</option>
					))}
				</select>
			</label>
			{'roleIds' in condition && (
				<RoleChecklist
					legend="Roles"
					roles={roles}
					selected={condition.roleIds}
					onChange={(roleIds) => onChange({ kind: condition.kind, roleIds })}
				/>
			)}
		</>
	);
}

function StepFields({
	step,
	index,
	roles,
	channels,
	messageLength,
	onChange,
}: {
	step: StepDraft;
	index: number;
	roles: readonly RoleChoice[];
	channels: readonly ChannelChoice[];
	messageLength: number;
	onChange: (next: StepDraft) => void;
}) {
	const place = `Step ${index + 1}`;
	switch (step.kind) {
		case 'wait':
			return (
				<p>
					<label>
						{place}: wait{' '}
						<input
							type="number"
							min={1}
							step={1}
							inputMode="numeric"
							value={step.amount}
							onChange={(event) => onChange({ ...step, amount: event.target.value })}
						/>
					</label>{' '}
					<label>
						<span className="visually-hidden">Unit</span>
						<select value={step.unit} onChange={(event) => onChange({ ...step, unit: event.target.value as WaitUnit })}>
							{UNITS.map((unit) => (
								<option key={unit} value={unit}>
									{unit}
								</option>
							))}
						</select>
					</label>
				</p>
			);
		case 'check':
			return (
				<ConditionFields
					label={`${place}: stop unless`}
					condition={step.condition}
					roles={roles}
					onChange={(condition) => onChange({ kind: 'check', condition })}
				/>
			);
		case 'post':
			return (
				<>
					<p>
						<label>
							{place}: post in{' '}
							<select value={step.channelId} onChange={(event) => onChange({ ...step, channelId: event.target.value })}>
								<option value="">Choose a channel</option>
								{channels.map((channel) => (
									<option key={channel.id} value={channel.id}>
										#{channel.name}
										{channel.botCanPost ? '' : " (the bot can't post here yet)"}
									</option>
								))}
							</select>
						</label>
					</p>
					<p>
						<label>
							Message
							<br />
							<textarea
								rows={4}
								cols={50}
								maxLength={messageLength}
								value={step.message}
								onChange={(event) => onChange({ ...step, message: event.target.value })}
							/>
						</label>
					</p>
					<p className="hint">
						{step.message.length} of {messageLength} characters. {'{user}'} mentions the member (the only one pinged),{' '}
						{'{role}'} shows the trigger's role, {'{server}'} the server's name, and {'{days}'} the days waited so far.
					</p>
				</>
			);
	}
}

export interface EditorProps {
	guildId: string;
	page: AutomationsPage;
	/** The automation being changed, or null for a new one. */
	editing: { id: number; spec: AutomationSpec; runsUnderWay: number } | null;
	start: Draft;
	fetchFn?: typeof fetch;
	/** Just before the save is sent: the page notes how many stream pages it had. */
	onSaving?: () => void;
	/** With the automation's ID, null for a new one, as `onCancel`. */
	onSaved: (page: AutomationsPage, name: string, id: number | null) => void;
	onCancel: (id: number | null) => void;
}

/** A new automation's form, or one's to change (decision 0028); the bot checks it again on save. */
export function AutomationEditor({ guildId, page, editing, start, fetchFn, onSaving, onSaved, onCancel }: EditorProps) {
	const [draft, setDraft] = useState(start);
	const [saving, setSaving] = useState(false);
	const [problem, setProblem] = useState<{ text: string; field: string | null } | null>(null);
	const formId = useId();
	const formRef = useRef<HTMLFormElement>(null);
	const nameRef = useRef<HTMLInputElement>(null);
	const limits = page.limits;

	// Opened from a button that's now gone (New automation, Edit): focus moves into the form.
	useEffect(() => {
		nameRef.current?.focus();
	}, []);

	const update = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
	const setStep = (index: number, next: StepDraft) =>
		update({ steps: draft.steps.map((step, i) => (i === index ? next : step)) });
	const moveStep = (index: number, by: -1 | 1) => {
		const steps = [...draft.steps];
		const [step] = steps.splice(index, 1);
		steps.splice(index + by, 0, step!);
		update({ steps });
	};
	const setCondition = (index: number, next: ConditionDraft) =>
		update({ conditions: draft.conditions.map((condition, i) => (i === index ? next : condition)) });

	const checked = toSpec(draft);
	const ending =
		editing !== null && editing.runsUnderWay > 0 && checked.ok && endsRuns(editing.spec, checked.spec)
			? editing.runsUnderWay
			: 0;
	const postCount = draft.steps.filter((step) => step.kind === 'post').length;

	const showProblem = (text: string, field: string | null) => {
		setProblem({ text, field });
		// The field at fault, where the form can tell it; else the problem itself.
		const target = field
			? formRef.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, textarea)`)
			: null;
		(target ?? formRef.current?.querySelector<HTMLElement>('.notice-problem'))?.focus();
	};

	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (saving) return;
		if (!checked.ok) return showProblem(checked.problem.text, checked.problem.field);
		setSaving(true);
		setProblem(null);
		onSaving?.();
		const answer = await saveAutomation(guildId, editing?.id ?? null, draft.name, checked.spec, fetchFn);
		setSaving(false);
		if (!answer.ok)
			return showProblem(saveProblemText(answer.problem, page, limits['automations']), fieldOf(answer.problem));
		onSaved(answer.page, draft.name.trim(), editing?.id ?? null);
	};

	const fieldProps = (field: string) => ({
		'data-field': field,
		className: problem?.field === field ? 'field-problem' : undefined,
	});

	return (
		<form
			ref={formRef}
			onSubmit={(event) => void save(event)}
			aria-labelledby={`${formId}-title`}
			className="automation-editor"
		>
			<h2 id={`${formId}-title`}>{editing ? `Change ${start.name}` : 'New automation'}</h2>
			{problem && (
				<section aria-live="polite" className="notice notice-problem" tabIndex={-1}>
					<p>{problem.text}</p>
				</section>
			)}
			<p {...fieldProps('name')}>
				<label>
					Name{' '}
					<input
						ref={nameRef}
						value={draft.name}
						maxLength={limits['nameLength']}
						onChange={(event) => update({ name: event.target.value })}
					/>
				</label>
			</p>
			<fieldset>
				<legend>When</legend>
				<p>
					<label>
						<span className="visually-hidden">What happens</span>
						<select value={draft.trigger} onChange={(event) => update({ trigger: event.target.value as TriggerKind })}>
							{TRIGGERS.map(({ kind, label }) => (
								<option key={kind} value={kind}>
									{label}
								</option>
							))}
						</select>
					</label>
				</p>
				{draft.trigger !== 'member_joined' && (
					<p {...fieldProps('role')}>
						<label>
							Role{' '}
							<select value={draft.roleId} onChange={(event) => setDraft(withTriggerRole(draft, event.target.value))}>
								<option value="">Choose a role</option>
								{page.roles.map((role) => (
									<option key={role.id} value={role.id}>
										{role.name}
									</option>
								))}
							</select>
						</label>
					</p>
				)}
			</fieldset>
			<fieldset>
				<legend>Only if (all must hold when it starts)</legend>
				{draft.conditions.length === 0 && <p>No conditions: it starts for everyone.</p>}
				<ol>
					{draft.conditions.map((condition, index) => (
						<li key={index} {...fieldProps(`conditions[${index}]`)}>
							<ConditionFields
								label={`Condition ${index + 1}:`}
								condition={condition}
								roles={page.roles}
								onChange={(next) => setCondition(index, next)}
							/>
							<button
								type="button"
								onClick={() => update({ conditions: draft.conditions.filter((_, i) => i !== index) })}
							>
								Remove condition {index + 1}
							</button>
						</li>
					))}
				</ol>
				<button
					type="button"
					disabled={draft.conditions.length >= (limits['conditions'] ?? Infinity)}
					onClick={() => update({ conditions: [...draft.conditions, { kind: 'not_bot' }] })}
				>
					Add a condition
				</button>
			</fieldset>
			<fieldset {...fieldProps('steps')}>
				<legend>Then, in order</legend>
				{draft.steps.length === 0 && <p>No steps yet.</p>}
				<ol>
					{draft.steps.map((step, index) => (
						<li key={index} {...fieldProps(`steps[${index}]`)}>
							<StepFields
								step={step}
								index={index}
								roles={page.roles}
								channels={page.channels}
								messageLength={limits['messageLength'] ?? 2000}
								onChange={(next) => setStep(index, next)}
							/>
							<p>
								<button type="button" disabled={index === 0} onClick={() => moveStep(index, -1)}>
									Move step {index + 1} up
								</button>{' '}
								<button type="button" disabled={index === draft.steps.length - 1} onClick={() => moveStep(index, 1)}>
									Move step {index + 1} down
								</button>{' '}
								<button type="button" onClick={() => update({ steps: draft.steps.filter((_, i) => i !== index) })}>
									Remove step {index + 1}
								</button>
							</p>
						</li>
					))}
				</ol>
				<p>
					<button
						type="button"
						disabled={draft.steps.length >= (limits['steps'] ?? Infinity)}
						onClick={() => update({ steps: [...draft.steps, { kind: 'wait', amount: '1', unit: 'days' }] })}
					>
						Add a wait
					</button>{' '}
					<button
						type="button"
						disabled={draft.steps.length >= (limits['steps'] ?? Infinity)}
						onClick={() =>
							update({
								steps: [
									...draft.steps,
									{ kind: 'check', condition: { kind: 'has_any', roleIds: draft.roleId ? [draft.roleId] : [] } },
								],
							})
						}
					>
						Add a check
					</button>{' '}
					<button
						type="button"
						disabled={draft.steps.length >= (limits['steps'] ?? Infinity) || postCount >= (limits['posts'] ?? Infinity)}
						onClick={() => update({ steps: [...draft.steps, { kind: 'post', channelId: '', message: '' }] })}
					>
						Add a post
					</button>
				</p>
				<p className="hint">
					A wait counts from when the step before it ran; the longest in all is a year ({UNIT_MINUTES.days * 365}{' '}
					minutes). A check ends the run quietly when it doesn't hold. The last step must do something.
				</p>
			</fieldset>
			{ending > 0 && (
				<section className="notice">
					<p>
						Saving these changes to its trigger or steps ends the {ending === 1 ? 'member' : `${ending} members`} part
						way through it.
					</p>
				</section>
			)}
			<p>
				<button type="submit" disabled={saving}>
					{editing ? 'Save' : 'Create'}
				</button>{' '}
				<button type="button" onClick={() => onCancel(editing?.id ?? null)} disabled={saving}>
					Cancel
				</button>
			</p>
		</form>
	);
}

/** The form's field a refusal is about, where it names one the form shows. */
function fieldOf(problem: SaveProblem): string | null {
	if (problem.kind !== 'invalid-spec') return problem.kind === 'duplicate' ? 'name' : null;
	const match = /^spec\.(steps|conditions)\[(\d+)\]/.exec(problem.path);
	return match ? `${match[1]}[${match[2]}]` : problem.path === 'spec.steps' ? 'steps' : null;
}
