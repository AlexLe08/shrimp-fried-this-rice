import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, ButtonRow, ChoiceList, Hint, Notice, VisuallyHidden } from './ui.tsx';
import {
	UNIT_MINUTES,
	endsRuns,
	toSpec,
	withTriggerRole,
	withoutMissing,
	type ConditionDraft,
	type Draft,
	type StepDraft,
	type TriggerKind,
	type WaitUnit,
} from './automationDraft.ts';
import {
	botRoleWarning,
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
	max,
	onChange,
	legend,
	giving = false,
}: {
	roles: readonly RoleChoice[];
	selected: readonly string[];
	max: number;
	onChange: (ids: string[]) => void;
	legend: string;
	/** For a step giving or taking them: a role the admin can't give can't be ticked (the bot would refuse the save). */
	giving?: boolean;
}) {
	const full = selected.length >= max;
	return (
		<fieldset>
			<legend>{legend}</legend>
			<ChoiceList>
				{roles.map((role) => {
					const checked = selected.includes(role.id);
					const notYours = giving && !role.canGive;
					return (
						<li key={role.id}>
							<label>
								<input
									type="checkbox"
									checked={checked}
									// At the most a list may name, only ticked ones can change; one
									// ticked that they can't give can still be unticked.
									disabled={!checked && (full || notYours)}
									onChange={(event) =>
										onChange(event.target.checked ? [...selected, role.id] : selected.filter((id) => id !== role.id))
									}
								/>{' '}
								{role.name}
								{notYours && " (you can't give this one in Discord)"}
							</label>
						</li>
					);
				})}
			</ChoiceList>
			{full && <Hint>{max} roles is the most one list may name.</Hint>}
		</fieldset>
	);
}

function ConditionFields({
	condition,
	roles,
	maxRoles,
	onChange,
	label,
	place,
}: {
	condition: ConditionDraft;
	roles: readonly RoleChoice[];
	maxRoles: number;
	onChange: (next: ConditionDraft) => void;
	label: string;
	/** Which condition or step, for its checklist's name: "Condition 1", "Step 2". */
	place: string;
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
					legend={`${place}'s roles`}
					roles={roles}
					max={maxRoles}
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
	trigger,
	roles,
	channels,
	messageLength,
	maxRoles,
	botManagesRoles,
	onChange,
}: {
	step: StepDraft;
	index: number;
	trigger: TriggerKind;
	roles: readonly RoleChoice[];
	channels: readonly ChannelChoice[];
	messageLength: number;
	maxRoles: number;
	botManagesRoles: boolean;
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
							type="text"
							inputMode="numeric"
							size={6}
							value={step.amount}
							onChange={(event) => onChange({ ...step, amount: event.target.value })}
						/>
					</label>{' '}
					<label>
						<VisuallyHidden>{place}'s unit</VisuallyHidden>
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
					place={place}
					condition={step.condition}
					roles={roles}
					maxRoles={maxRoles}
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
							{place}'s message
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
					<Hint>
						{step.message.length} of {messageLength} characters. {'{user}'} mentions the member (the only one pinged),
						{trigger === 'member_joined' ? '' : " {role} shows the trigger's role,"} {'{server}'} the server's name, and{' '}
						{'{days}'} the days waited so far.
					</Hint>
				</>
			);
		case 'add_roles':
		case 'remove_roles': {
			const warning = botRoleWarning(step.roleIds, { roles: [...roles], botManagesRoles });
			return (
				<>
					<RoleChecklist
						legend={`${place}: ${step.kind === 'add_roles' ? 'give' : 'take'} these roles`}
						roles={roles}
						max={maxRoles}
						selected={step.roleIds}
						giving
						onChange={(roleIds) => onChange({ kind: step.kind, roleIds })}
					/>
					{warning && <Hint>{warning} Until then, a run reaching this step pauses the automation.</Hint>}
				</>
			);
		}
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

/** The form's field a problem is about: one it names, or the first that uses a role or channel the bot refused. */
function fieldOf(problem: SaveProblem, draft: Draft): string | null {
	switch (problem.kind) {
		case 'duplicate':
			return 'name';
		case 'invalid-spec': {
			const match = /^spec\.(steps|conditions)\[(\d+)\]/.exec(problem.path);
			return match ? `${match[1]}[${match[2]}]` : problem.path === 'spec.steps' ? 'steps' : null;
		}
		case 'unknown-role':
		case 'role-not-yours': {
			if (draft.roleId === problem.roleId) return 'role';
			const has = (c: ConditionDraft) => 'roleIds' in c && c.roleIds.includes(problem.roleId);
			const condition = draft.conditions.findIndex(has);
			if (condition >= 0) return `conditions[${condition}]`;
			const step = draft.steps.findIndex(
				(s) =>
					(s.kind === 'check' && has(s.condition)) ||
					((s.kind === 'add_roles' || s.kind === 'remove_roles') && s.roleIds.includes(problem.roleId)),
			);
			return step >= 0 ? `steps[${step}]` : null;
		}
		case 'unusable-channel': {
			const step = draft.steps.findIndex((s) => s.kind === 'post' && s.channelId === problem.channelId);
			return step >= 0 ? `steps[${step}]` : null;
		}
		default:
			return null;
	}
}

/** A new automation's form, or one's to change (decision 0028); the bot checks it again on save. */
export function AutomationEditor({ guildId, page, editing, start, fetchFn, onSaving, onSaved, onCancel }: EditorProps) {
	// Roles and channels the page no longer offers are cleared, which the form
	// couldn't show or untick, and the admin told to choose again.
	const [opened] = useState(() => withoutMissing(start, page.roles, page.channels));
	const [draft, setDraft] = useState(opened.draft);
	const [saving, setSaving] = useState(false);
	// Each problem a new object, so the same one met twice is focused again.
	const [problem, setProblem] = useState<{ text: string; field: string | null } | null>(null);
	// What a move or a removal did, read out in the form's own live region.
	const [said, setSaid] = useState('');
	// The control to focus after the render a move or removal makes, by its
	// data-focus name; a new object each time, so the same one asked twice is focused.
	const [focusNext, setFocusNext] = useState<{ name: string } | null>(null);
	const formId = useId();
	const formRef = useRef<HTMLFormElement>(null);
	const nameRef = useRef<HTMLInputElement>(null);
	const problemRef = useRef<HTMLElement>(null);
	const limits = page.limits;
	const maxRoles = limits['rolesPerList'] ?? Infinity;
	const formLimits = {
		...(limits['waitMinutes'] !== undefined && { waitMinutes: limits['waitMinutes'] }),
		...(limits['rolesPerList'] !== undefined && { rolesPerList: limits['rolesPerList'] }),
	};

	// Opened from a button that's now gone (New automation, Edit): focus moves into the form.
	useEffect(() => {
		nameRef.current?.focus();
	}, []);

	// Once React has rendered the problem: the field at fault, else the problem itself.
	useEffect(() => {
		if (!problem) return;
		const form = formRef.current;
		const field = problem.field
			? form?.querySelector<HTMLElement>(`[data-field="${problem.field}"] :is(input, select, textarea)`)
			: null;
		(field ?? problemRef.current)?.focus();
	}, [problem]);

	useEffect(() => {
		if (!focusNext) return;
		formRef.current?.querySelector<HTMLElement>(`[data-focus="${focusNext.name}"]`)?.focus();
	}, [focusNext]);

	const update = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
	const setStep = (index: number, next: StepDraft) =>
		update({ steps: draft.steps.map((step, i) => (i === index ? next : step)) });
	const moveStep = (index: number, by: -1 | 1) => {
		const steps = [...draft.steps];
		const [step] = steps.splice(index, 1);
		steps.splice(index + by, 0, step!);
		update({ steps });
		const to = index + by;
		// The same button on the moved step, or the other if it's now at that end.
		const edge = (by === -1 && to === 0) || (by === 1 && to === steps.length - 1);
		setFocusNext({ name: `${edge ? (by === -1 ? 'down' : 'up') : by === -1 ? 'up' : 'down'}-${to}` });
		setSaid(`Step ${index + 1} moved ${by === -1 ? 'up' : 'down'}, to step ${to + 1}.`);
	};
	const removeStep = (index: number) => {
		update({ steps: draft.steps.filter((_, i) => i !== index) });
		// The step now in its place, else the one before, else Add a wait.
		const left = draft.steps.length - 1;
		setFocusNext({ name: left === 0 ? 'add-step' : `remove-step-${Math.min(index, left - 1)}` });
		setSaid(`Step ${index + 1} removed.`);
	};
	const removeCondition = (index: number) => {
		update({ conditions: draft.conditions.filter((_, i) => i !== index) });
		const left = draft.conditions.length - 1;
		setFocusNext({ name: left === 0 ? 'add-condition' : `remove-condition-${Math.min(index, left - 1)}` });
		setSaid(`Condition ${index + 1} removed.`);
	};
	const setCondition = (index: number, next: ConditionDraft) =>
		update({ conditions: draft.conditions.map((condition, i) => (i === index ? next : condition)) });

	const checked = toSpec(draft, formLimits);
	const ending =
		editing !== null && editing.runsUnderWay > 0 && checked.ok && endsRuns(editing.spec, checked.spec)
			? editing.runsUnderWay
			: 0;
	const postCount = draft.steps.filter((step) => step.kind === 'post').length;
	const atStepLimit = draft.steps.length >= (limits['steps'] ?? Infinity);

	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (saving) return;
		if (!checked.ok) return setProblem({ text: checked.problem.text, field: checked.problem.field });
		setSaving(true);
		setProblem(null);
		onSaving?.();
		const answer = await saveAutomation(guildId, editing?.id ?? null, draft.name, checked.spec, fetchFn);
		setSaving(false);
		if (!answer.ok) {
			return setProblem({
				text: saveProblemText(answer.problem, page, limits['automations']),
				field: fieldOf(answer.problem, draft),
			});
		}
		onSaved(answer.page, draft.name.trim(), editing?.id ?? null);
	};

	// Names a control a move or removal may focus next.
	const focusAttr = (name: string) => ({ 'data-focus': name });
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
			// The form's own checks say what's wrong, in its words, rather than the browser's.
			noValidate
		>
			<h2 id={`${formId}-title`}>{editing ? `Change ${start.name}` : 'New automation'}</h2>
			<div aria-live="polite">
				{problem && (
					<Notice as="section" kind="problem" ref={problemRef} tabIndex={-1}>
						<p>{problem.text}</p>
					</Notice>
				)}
				<VisuallyHidden as="p">{said}</VisuallyHidden>
			</div>
			{opened.dropped && (
				<Notice as="section">
					<p>
						A role or channel it named is gone, or no longer one you can choose: it's cleared below. Choose again before
						saving.
					</p>
				</Notice>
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
						<VisuallyHidden>What happens</VisuallyHidden>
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
				{draft.trigger !== 'member_joined' && (
					<>
						<p>
							<label>
								<input
									type="checkbox"
									checked={draft.botChangesTrigger}
									onChange={(event) => update({ botChangesTrigger: event.target.checked })}
								/>{' '}
								This bot's own changes can start it
							</label>
						</p>
						<Hint>
							Ticked, a role another of this server's automations gives or takes starts it too (a join role, then a
							check-in on that role). Roles other bots give count as a person's either way.
						</Hint>
					</>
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
								place={`Condition ${index + 1}`}
								condition={condition}
								roles={page.roles}
								maxRoles={maxRoles}
								onChange={(next) => setCondition(index, next)}
							/>
							<Button type="button" {...focusAttr(`remove-condition-${index}`)} onClick={() => removeCondition(index)}>
								Remove condition {index + 1}
							</Button>
						</li>
					))}
				</ol>
				<Button
					type="button"
					{...focusAttr('add-condition')}
					disabled={draft.conditions.length >= (limits['conditions'] ?? Infinity)}
					onClick={() => update({ conditions: [...draft.conditions, { kind: 'not_bot' }] })}
				>
					Add a condition
				</Button>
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
								trigger={draft.trigger}
								roles={page.roles}
								channels={page.channels}
								messageLength={limits['messageLength'] ?? 2000}
								maxRoles={maxRoles}
								botManagesRoles={page.botManagesRoles}
								onChange={(next) => setStep(index, next)}
							/>
							<ButtonRow>
								<Button
									type="button"
									{...focusAttr(`up-${index}`)}
									disabled={index === 0}
									onClick={() => moveStep(index, -1)}
								>
									Move step {index + 1} up
								</Button>
								<Button
									type="button"
									{...focusAttr(`down-${index}`)}
									disabled={index === draft.steps.length - 1}
									onClick={() => moveStep(index, 1)}
								>
									Move step {index + 1} down
								</Button>
								<Button type="button" {...focusAttr(`remove-step-${index}`)} onClick={() => removeStep(index)}>
									Remove step {index + 1}
								</Button>
							</ButtonRow>
						</li>
					))}
				</ol>
				<ButtonRow>
					<Button
						type="button"
						{...focusAttr('add-step')}
						disabled={atStepLimit}
						onClick={() => update({ steps: [...draft.steps, { kind: 'wait', amount: '1', unit: 'days' }] })}
					>
						Add a wait
					</Button>
					<Button
						type="button"
						disabled={atStepLimit}
						onClick={() =>
							update({
								steps: [
									...draft.steps,
									// A role trigger's role to start with (the check-in's "do they still have it?").
									{
										kind: 'check',
										condition: {
											kind: 'has_any',
											roleIds: draft.trigger !== 'member_joined' && draft.roleId ? [draft.roleId] : [],
										},
									},
								],
							})
						}
					>
						Add a check
					</Button>
					<Button
						type="button"
						disabled={atStepLimit || postCount >= (limits['posts'] ?? Infinity)}
						onClick={() => update({ steps: [...draft.steps, { kind: 'post', channelId: '', message: '' }] })}
					>
						Add a post
					</Button>
					<Button
						type="button"
						disabled={atStepLimit}
						onClick={() => update({ steps: [...draft.steps, { kind: 'add_roles', roleIds: [] }] })}
					>
						Add roles to give
					</Button>
					<Button
						type="button"
						disabled={atStepLimit}
						onClick={() => update({ steps: [...draft.steps, { kind: 'remove_roles', roleIds: [] }] })}
					>
						Add roles to take
					</Button>
				</ButtonRow>
				<Hint>
					A wait counts from when the step before it ran; the longest in all is a year ({UNIT_MINUTES.days * 365}{' '}
					minutes). A check ends the run quietly when it doesn't hold. The last step must post, or give or take roles.
					At most {limits['posts'] ?? 3} posts.
				</Hint>
			</fieldset>
			{ending > 0 && (
				<Notice as="section">
					<p>
						Saving these changes to its trigger or steps ends the {ending === 1 ? 'member' : `${ending} members`} part
						way through it.
					</p>
				</Notice>
			)}
			<ButtonRow>
				<Button type="submit" disabled={saving}>
					{editing ? 'Save' : 'Create'}
				</Button>
				<Button type="button" onClick={() => onCancel(editing?.id ?? null)} disabled={saving}>
					Cancel
				</Button>
			</ButtonRow>
		</form>
	);
}
