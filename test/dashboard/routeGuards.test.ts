import { describe, expect, it, vi } from 'vitest';
import type { DashboardGuild, DashboardMember, ServerRights } from '../../src/dashboard/access.ts';
import { afresh } from '../../src/dashboard/routeGuards.ts';

const guild = { id: 'g1' } as unknown as DashboardGuild;
const member = { id: 'u1' } as unknown as DashboardMember;
const context = { get: (key: string) => (key === 'server' ? { id: 'g1' } : { user_id: 'u1' }) } as never;

function deps(rights: Partial<ServerRights> | null, options: { guild?: boolean; member?: boolean } = {}) {
	return {
		freshRights: vi.fn(async () => rights as ServerRights | null),
		guildIn: vi.fn(() => (options.guild === false ? undefined : guild)),
		freshMember: vi.fn(async () => (options.member === false ? null : member)),
	};
}

describe('afresh', () => {
	it('gives the server, and the member fetched only when asked for', async () => {
		const plain = deps({ moderator: true });
		await expect(afresh(plain, context, 'moderator')).resolves.toEqual({ guild });
		expect(plain.freshMember).not.toHaveBeenCalled();

		const withMember = deps({ admin: true, moderator: true });
		await expect(afresh(withMember, context, 'admin', { member: true })).resolves.toEqual({ guild, member });
		expect(withMember.freshMember).toHaveBeenCalledWith(guild, 'u1');
	});

	it('refuses without the right afresh, asking Discord for the member no further', async () => {
		for (const rights of [null, { admin: false, moderator: true }]) {
			const refused = deps(rights);
			await expect(afresh(refused, context, 'admin', { member: true })).resolves.toBeNull();
			expect(refused.freshMember).not.toHaveBeenCalled();
		}
	});

	it('refuses when the bot has left the server, or the member could not be fetched', async () => {
		const botLeft = deps({ admin: true }, { guild: false });
		await expect(afresh(botLeft, context, 'admin', { member: true })).resolves.toBeNull();
		expect(botLeft.freshMember).not.toHaveBeenCalled();
		await expect(
			afresh(deps({ admin: true }, { member: false }), context, 'admin', { member: true }),
		).resolves.toBeNull();
	});
});
