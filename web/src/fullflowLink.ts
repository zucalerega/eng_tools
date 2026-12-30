import type { ReactNode } from "react";

// FullFlow in Piper: the FullFlow button in a diagram's bar, which makes a network for the diagram, or opens one,
// beside it (split.ts). The apps don't import each other (CLAUDE.md), so FullFlow offers it here, and App.tsx, which
// puts the apps together, hands it over (provide), as Piper's P&IDs are to FullFlow (piperLink.ts).

export interface FullflowButtonProps {
    diagram: { id: number; name: string };
    /** Called before the page goes on to a network: what isn't saved is saved, and the diagram let go. False: it
     * couldn't be saved, so the page stays. */
    leave: () => Promise<boolean>;
    readOnly: boolean; // connected networks only, to open: none made or connected (the demo, a deleted diagram)
}

let button: ((props: FullflowButtonProps) => ReactNode) | null = null;

export const fullflowLink = {
    provide(given: (props: FullflowButtonProps) => ReactNode) {
        button = given;
    },
    /** The button (nothing, on a site put together without FullFlow). */
    button: (props: FullflowButtonProps): ReactNode => (button ? button(props) : null),
};
