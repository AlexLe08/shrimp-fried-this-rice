import type { ReactNode } from 'react';
import type { ChannelChoice, PingRoleChoice, RoleChoice } from './choices.ts';

interface SelectProps {
	value: string;
	onChange: (id: string) => void;
	disabled?: boolean | undefined;
	/** The options before the list's: None, Off, No one, or a disabled "Choose…". */
	children?: ReactNode;
}

/** The channels the bot offers, each `#name` then what `note` says of it, such as what the bot lacks there. */
export function ChannelSelect<C extends { id: string; name: string }>({
	channels,
	note,
	value,
	onChange,
	disabled,
	children,
}: SelectProps & { channels: readonly C[]; note: (channel: C) => string }) {
	return (
		<select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
			{children}
			{channels.map((channel) => (
				<option key={channel.id} value={channel.id}>
					#{channel.name}
					{note(channel)}
				</option>
			))}
		</select>
	);
}

/** A channel's note where the bot says only whether it can post there. */
export function cantPostNote(channel: ChannelChoice): string {
	return channel.botCanPost ? '' : " (the bot can't post here)";
}

/**
 * The roles the bot offers, by name; `ping`, a role to ping, each as a
 * mention, marked where only Mention Everyone in the channel reaches it.
 */
export function RoleSelect(
	props: SelectProps &
		({ ping: true; roles: readonly PingRoleChoice[] } | { ping?: false; roles: readonly RoleChoice[] }),
) {
	const { value, onChange, disabled, children } = props;
	return (
		<select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
			{children}
			{props.ping
				? props.roles.map((role) => (
						<option key={role.id} value={role.id}>
							@{role.name}
							{role.mentionable ? '' : ' (takes Mention Everyone)'}
						</option>
					))
				: props.roles.map((role) => (
						<option key={role.id} value={role.id}>
							{role.name}
						</option>
					))}
		</select>
	);
}
