// What the bot offers a page to choose from, as each settings and feature page has it.

/** A role, as the bot offers it (highest first, as Discord lists them). */
export interface RoleChoice {
	id: string;
	name: string;
}

/** A channel the viewer may choose (they can view and send in it), and whether the bot can post there now. */
export interface ChannelChoice {
	id: string;
	name: string;
	botCanPost: boolean;
}
