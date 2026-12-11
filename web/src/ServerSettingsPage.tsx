import { useEffect, useState, type FormEvent } from 'react';
import {
	loadServerSettings,
	saveServerSettings,
	type ServerSettings,
	type ServerSettingsChange,
	type ServerSettingsProblem,
} from './serverSettings.ts';
import { CommandAccessSection } from './CommandAccessSection.tsx';
import { NoticesChannelSection } from './NoticesChannelSection.tsx';
import { FollowUpsSection } from './FollowUpsSection.tsx';
import { RemindersSection } from './RemindersSection.tsx';
import { UsernamesSection } from './UsernamesSection.tsx';

type Loaded =
	| { state: 'loading' }
	| { state: 'problem'; problem: ServerSettingsProblem }
	| { state: 'ready'; saved: ServerSettings };

// `admins-changed`: refused as `admins-not-yours`, though they never could
// change the admins, because someone who can did meanwhile.
type Notice = 'saved' | 'admins-changed' | ServerSettingsProblem;

type Tier = 'none' | 'moderator' | 'admin';

function problemText(problem: ServerSettingsProblem, maxRoles: number): string {
	switch (problem) {
		case 'signed-out':
			return "You're signed out. Sign in on the dashboard, then open this page again.";
		case 'not-found':
			return "Not found. This page is for a server's admins, in a server the bot is in. If that's you, Discord may not have answered: try again in a minute.";
		case 'unknown-role':
			return 'A role you chose is no longer in the server. The list is up to date now: check your choices and save again.';
		case 'too-many-roles':
			return `Each tier can have at most ${maxRoles} roles.`;
		case 'role-in-both':
			return 'A role can be an admin role or a moderator role, not both.';
		case 'admins-not-yours':
			return "Only the server's owner and Administrators can change the admins, and you no longer can. The page shows the admins as they are now, with your changes to the moderators kept: check them and save again.";
		case 'too-many-requests':
			return 'Too many requests. Wait a minute, then try again.';
		case 'unreachable':
			return "The bot didn't answer. It may be restarting: try again in a moment.";
		case 'failed':
			return 'Something went wrong. Please try again.';
	}
}

const changeOf = (settings: ServerSettings): ServerSettingsChange => ({
	manageServerIsAdmin: settings.manageServerIsAdmin,
	adminRoleIds: settings.adminRoleIds,
	moderatorRoleIds: settings.moderatorRoleIds,
});

/**
 * Their changes laid over settings loaded again, for saving once more; roles
 * gone from the server go. Whoever may change the admins keeps the whole
 * form. Whoever may not takes the switch and the admin roles as they now are,
 * as the bot refuses any difference, and the moderators as they now are with
 * their own changes since loading on top: what someone else changed meanwhile
 * stays, and a role they tried to make an admin keeps the tier it has.
 */
function rebase(form: ServerSettingsChange, loaded: ServerSettings, fresh: ServerSettings): ServerSettingsChange {
	const offered = new Set(fresh.choices.map((choice) => choice.id));
	if (fresh.canChangeAdmins) {
		return {
			manageServerIsAdmin: form.manageServerIsAdmin,
			adminRoleIds: form.adminRoleIds.filter((id) => offered.has(id)),
			moderatorRoleIds: form.moderatorRoleIds.filter((id) => offered.has(id)),
		};
	}
	const admins = new Set(fresh.adminRoleIds);
	const before = new Set(loaded.moderatorRoleIds);
	const after = new Set(form.moderatorRoleIds);
	const added = form.moderatorRoleIds.filter((id) => !before.has(id));
	// Removed means set to no access; one they tried to make an admin wasn't.
	const triedAdmin = new Set(form.adminRoleIds);
	const removed = (id: string) => before.has(id) && !after.has(id) && !triedAdmin.has(id);
	const moderators = [...fresh.moderatorRoleIds.filter((id) => !removed(id)), ...added];
	return {
		manageServerIsAdmin: fresh.manageServerIsAdmin,
		adminRoleIds: fresh.adminRoleIds,
		moderatorRoleIds: [...new Set(moderators)].filter((id) => offered.has(id) && !admins.has(id)),
	};
}

// In order: the bot counts a reordering of the admin roles as a change to them.
function sameChange(a: ServerSettingsChange, b: ServerSettingsChange): boolean {
	return (
		a.manageServerIsAdmin === b.manageServerIsAdmin &&
		a.adminRoleIds.join() === b.adminRoleIds.join() &&
		a.moderatorRoleIds.join() === b.moderatorRoleIds.join()
	);
}

/**
 * A server's settings that every feature reads (decision 0025), for its
 * admins: who else is an admin, and who is a moderator. Each role is in one
 * tier at most, so each has one choice. The owner and Administrators change
 * the admins; other admins see that part greyed out and change the
 * moderators. The bot checks everything again on save; what this page
 * enforces only saves a refusal.
 */
export function ServerSettingsPage({ guildId, fetchFn }: { guildId: string; fetchFn?: typeof fetch }) {
	const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
	const [form, setForm] = useState<ServerSettingsChange>({
		manageServerIsAdmin: false,
		adminRoleIds: [],
		moderatorRoleIds: [],
	});
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<Notice | null>(null);
	// An effect's dependency, so "Try again" loads afresh without a reload.
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		let stale = false;
		void loadServerSettings(guildId, fetchFn).then((answer) => {
			if (stale) return;
			if (!answer.ok) {
				setLoaded({ state: 'problem', problem: answer.problem });
				return;
			}
			setLoaded({ state: 'ready', saved: answer.settings });
			setForm(changeOf(answer.settings));
		});
		return () => {
			stale = true;
		};
	}, [guildId, fetchFn, attempt]);

	if (loaded.state === 'loading') return <p>Loading the settings…</p>;

	if (loaded.state === 'problem') {
		const final = loaded.problem === 'signed-out' || loaded.problem === 'not-found';
		return (
			<section aria-live="polite" className="notice notice-problem">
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
			</section>
		);
	}

	const { saved } = loaded;
	const { canChangeAdmins, maxRoles } = saved;
	const admins = new Set(form.adminRoleIds);
	const moderators = new Set(form.moderatorRoleIds);
	const tierOf = (id: string): Tier => (admins.has(id) ? 'admin' : moderators.has(id) ? 'moderator' : 'none');
	const changed = !sameChange(form, changeOf(saved));

	const edit = (next: ServerSettingsChange) => {
		setForm(next);
		setNotice(null);
	};

	// A role keeps its place in a tier it stays in, and joins the end of one it moves to.
	const setTier = (id: string, tier: Tier) => {
		const adminRoleIds = form.adminRoleIds.filter((roleId) => roleId !== id);
		const moderatorRoleIds = form.moderatorRoleIds.filter((roleId) => roleId !== id);
		if (tier === 'admin') adminRoleIds.push(id);
		if (tier === 'moderator') moderatorRoleIds.push(id);
		edit({ ...form, adminRoleIds, moderatorRoleIds });
	};

	const reload = async (notice: (fresh: ServerSettings) => Notice) => {
		const fresh = await loadServerSettings(guildId, fetchFn);
		if (fresh.ok) {
			setLoaded({ state: 'ready', saved: fresh.settings });
			setForm(rebase(form, saved, fresh.settings));
			setNotice(notice(fresh.settings));
		} else {
			// Not refreshed, so saying it's up to date would send them into the same refusal.
			setNotice(fresh.problem);
		}
	};

	const save = async (event: FormEvent) => {
		event.preventDefault();
		setSaving(true);
		setNotice(null);
		const answer = await saveServerSettings(guildId, form, fetchFn);
		if (answer.ok) {
			setLoaded({ state: 'ready', saved: answer.settings });
			setForm(changeOf(answer.settings));
			setNotice('saved');
		} else if (answer.problem === 'unknown-role') {
			await reload(() => 'unknown-role');
		} else if (answer.problem === 'admins-not-yours') {
			// Either they lost the right since loading (Administrator taken away),
			// or they never had it and the admins changed under them.
			await reload(() => (saved.canChangeAdmins ? 'admins-not-yours' : 'admins-changed'));
		} else {
			setNotice(answer.problem);
		}
		setSaving(false);
	};

	return (
		<>
			<form onSubmit={(event) => void save(event)}>
				<p>
					These settings are for every feature of the bot. The server's owner and members with Administrator are always
					admins. Admins manage the server's reminders, Minecraft servers and collections on this dashboard; moderators
					look after members, such as their collection entries. No one is either while in timeout.
				</p>
				{!canChangeAdmins && (
					<p className="hint">
						Only the server's owner and Administrators can change who the admins are. You can change the moderators.
					</p>
				)}
				<fieldset disabled={saving || !canChangeAdmins}>
					<legend>Manage Server</legend>
					<label>
						<input
							type="checkbox"
							checked={form.manageServerIsAdmin}
							onChange={(event) => edit({ ...form, manageServerIsAdmin: event.target.checked })}
						/>{' '}
						Members with Manage Server are admins
					</label>
					<p className="hint">
						Off unless you turn it on: Manage Server is often given for other bots or server tasks.
					</p>
				</fieldset>
				<fieldset disabled={saving}>
					<legend>
						Roles ({form.adminRoleIds.length} of {maxRoles} admin, {form.moderatorRoleIds.length} of {maxRoles}{' '}
						moderator)
					</legend>
					{saved.choices.length === 0 ? (
						<p>The server has no roles to choose.</p>
					) : (
						<ul className="choices">
							{saved.choices.map((choice) => {
								const tier = tierOf(choice.id);
								return (
									<li key={choice.id}>
										<label>
											{choice.name}{' '}
											<select
												aria-label={choice.name}
												aria-describedby="roles-hint"
												value={tier}
												// An admin role is the owner's and Administrators' to move.
												disabled={!canChangeAdmins && tier === 'admin'}
												onChange={(event) => setTier(choice.id, event.target.value as Tier)}
											>
												<option value="none">No access</option>
												<option
													value="moderator"
													disabled={tier !== 'moderator' && form.moderatorRoleIds.length >= maxRoles}
												>
													Moderator
												</option>
												<option
													value="admin"
													disabled={!canChangeAdmins || (tier !== 'admin' && form.adminRoleIds.length >= maxRoles)}
												>
													Admin
												</option>
											</select>
										</label>
									</li>
								);
							})}
						</ul>
					)}
					<p className="hint" id="roles-hint">
						Anyone who can give one of these roles can make themselves, or anyone else, an admin or moderator. @everyone
						and roles an integration holds aren't offered.
					</p>
				</fieldset>
				<button type="submit" disabled={saving || !changed}>
					{saving ? 'Saving…' : 'Save'}
				</button>
				<div aria-live="polite">
					{notice === 'saved' && (
						<p className="notice notice-saved">Saved. Members see the change on the dashboard within 30 seconds.</p>
					)}
					{notice === 'admins-changed' && (
						<p className="notice notice-problem">
							Someone changed the admins since you opened this page. It shows them as they are now, with your changes to
							the moderators kept: check them and save again.
						</p>
					)}
					{notice !== null && notice !== 'saved' && notice !== 'admins-changed' && (
						<p className="notice notice-problem">{problemText(notice, maxRoles)}</p>
					)}
				</div>
			</form>
			<NoticesChannelSection guildId={guildId} fetchFn={fetchFn} />
			<RemindersSection guildId={guildId} fetchFn={fetchFn} />
			<FollowUpsSection guildId={guildId} fetchFn={fetchFn} />
			{saved.isOwner && <UsernamesSection guildId={guildId} fetchFn={fetchFn} />}
			<CommandAccessSection
				guildId={guildId}
				fetchFn={fetchFn}
				rolesKey={`${saved.adminRoleIds.join()}|${saved.moderatorRoleIds.join()}`}
				roleCounts={{ admin: saved.adminRoleIds.length, moderator: saved.moderatorRoleIds.length }}
			/>
		</>
	);
}
