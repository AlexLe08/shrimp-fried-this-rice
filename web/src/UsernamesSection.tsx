import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
	loadSettings,
	saveSettings,
	type SettingsProblem,
	type UsernameSettings,
	type UsernameSettingsChange,
} from './collectionSettings.ts';

type Loaded =
	{ state: 'loading' } | { state: 'problem'; problem: SettingsProblem } | { state: 'ready'; saved: UsernameSettings };

type Notice = 'saved' | SettingsProblem;

function problemText(problem: SettingsProblem, maxRoles: number): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. Who sees usernames is the server's owner's to choose. If that's you, Discord may not have answered: try again in a minute.";
		case 'unknown-role':
			return 'A role you chose is no longer in the server. The list is up to date now: check your choices and save again.';
		case 'too-many-roles':
			return `You can choose at most ${maxRoles} roles.`;
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

function sameChoices(a: UsernameSettingsChange, b: UsernameSettingsChange): boolean {
	if (a.manageServer !== b.manageServer || a.roleIds.length !== b.roleIds.length) return false;
	const ids = new Set(a.roleIds);
	return b.roleIds.every((id) => ids.has(id));
}

/**
 * The owner's section of the settings page choosing who sees members'
 * usernames on the collections page (decision 0021; on the settings page,
 * decision 0030). Loaded on its own, as the notices channel is. The bot
 * checks everything again on save; what this enforces (the cap on roles,
 * only roles offered) only saves the owner a refusal.
 */
export function UsernamesSection({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch | undefined }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [form, setForm] = useState<UsernameSettingsChange>({ manageServer: false, roleIds: [] });
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<Notice | null>(null);

	// Bumped by "Try again", to load once more.
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let stale = false;
		void loadSettings(guildId, fetchFn).then((answer) => {
			if (stale) return;
			if (!answer.ok) {
				setLoaded({ state: 'problem', problem: answer.problem });
				return;
			}
			setLoaded({ state: 'ready', saved: answer.settings });
			setForm({ manageServer: answer.settings.manageServer, roleIds: answer.settings.roleIds });
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, attempt]);

	if (loaded.state === 'loading')
		return (
			<Section>
				<p>Loading who sees usernames…</p>
			</Section>
		);

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<Section>
				<div aria-live="polite" className="notice notice-problem">
					<p>{problemText(loaded.problem, 0)}</p>
					{final ? (
						<p>
							<a href="/">Go to the dashboard</a>
						</p>
					) : (
						<button
							type="button"
							onClick={() => {
								setLoaded({ state: 'loading' });
								setAttempt((count) => count + 1);
							}}
						>
							Try again
						</button>
					)}
				</div>
			</Section>
		);
	}

	const { saved } = loaded;
	const chosen = new Set(form.roleIds);
	const full = form.roleIds.length >= saved.maxRoles;
	const changed = !sameChoices(form, saved);

	const edit = (next: UsernameSettingsChange) => {
		setForm(next);
		setNotice(null);
	};

	const toggleRole = (id: string) => {
		if (chosen.has(id)) edit({ ...form, roleIds: form.roleIds.filter((roleId) => roleId !== id) });
		else if (!full) edit({ ...form, roleIds: [...form.roleIds, id] });
	};

	const save = async (event: FormEvent) => {
		event.preventDefault();
		setSaving(true);
		setNotice(null);
		const answer = await saveSettings(guildId, form, fetchFn);
		if (answer.ok) {
			setLoaded({ state: 'ready', saved: answer.settings });
			setForm({ manageServer: answer.settings.manageServer, roleIds: answer.settings.roleIds });
			setNotice('saved');
		} else if (answer.problem === 'unknown-role') {
			// The owner's other choices stay; only the roles gone from the server go.
			const fresh = await loadSettings(guildId, fetchFn);
			if (fresh.ok) {
				const offered = new Set(fresh.settings.choices.map((choice) => choice.id));
				setLoaded({ state: 'ready', saved: fresh.settings });
				setForm({ ...form, roleIds: form.roleIds.filter((id) => offered.has(id)) });
				setNotice('unknown-role');
			} else {
				// The list wasn't refreshed, so saying it's up to date would send the owner into the same refusal.
				setNotice(fresh.problem);
			}
		} else {
			setNotice(answer.problem);
		}
		setSaving(false);
	};

	return (
		<Section>
			<form onSubmit={(event) => void save(event)}>
				<p>
					The server's owner always sees members' usernames on the collections page. Choose who else does. No one sees
					them while in timeout.
				</p>
				<fieldset disabled={saving}>
					<legend>Permission</legend>
					<label>
						<input
							type="checkbox"
							checked={form.manageServer}
							onChange={(event) => edit({ ...form, manageServer: event.target.checked })}
						/>{' '}
						Members with Manage Server
					</label>
				</fieldset>
				<fieldset disabled={saving}>
					<legend>
						Roles ({form.roleIds.length} of {saved.maxRoles} chosen)
					</legend>
					{saved.choices.length === 0 ? (
						<p>The server has no roles to choose.</p>
					) : (
						<ul className="choices">
							{saved.choices.map((choice) => (
								<li key={choice.id}>
									<label>
										<input
											type="checkbox"
											checked={chosen.has(choice.id)}
											disabled={!chosen.has(choice.id) && full}
											onChange={() => toggleRole(choice.id)}
										/>{' '}
										{choice.name}
									</label>
								</li>
							))}
						</ul>
					)}
					<p className="hint">
						Anyone who can give one of these roles can let themselves, or anyone else, see usernames. @everyone and
						roles an integration holds aren't offered.
					</p>
				</fieldset>
				<button type="submit" disabled={saving || !changed}>
					{saving ? 'Saving…' : 'Save'}
				</button>
				<div aria-live="polite">
					{notice === 'saved' && (
						<p className="notice notice-saved">Saved. Open collection pages show the change within a minute or two.</p>
					)}
					{notice !== null && notice !== 'saved' && (
						<p className="notice notice-problem">{problemText(notice, saved.maxRoles)}</p>
					)}
				</div>
			</form>
		</Section>
	);
}

function Section({ children }: { children: ReactNode }) {
	return (
		<section aria-labelledby="usernames-heading">
			<h2 id="usernames-heading">Who sees usernames on the collections page</h2>
			{children}
		</section>
	);
}
