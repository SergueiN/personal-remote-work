import {withStore} from '../util/useValue.js';
import {buildUI, _div} from '../util/buildUI.js';
import {MakeAppStore} from '../stores/appStore.js';
import {WelcomeScreen} from './welcome.js';
import {CodeScreen} from './codePage.js';
import {SessionScreen} from './session.js';
import {GuideDialog} from './guide.js';

// Outermost component: creates the one app store and mounts everything into
// #app. The store is passed down as a prop (siblings share one long-lived
// instance), while the withStore key also makes it available via useStore().
//
// The page-level view switcher lives HERE: page.js decides which screen is
// on screen; the section components are passive content and never ask whether
// they should be visible (see docs P14 / §5.8).
export const PageLayout = withStore("appStore", MakeAppStore, ({store}) => {
    const {state: {View}} = store;

    buildUI("app", [
        _div({id: "viewSlot"}, [
            // One region, one decision: falsy children (P9) make the inactive
            // screen disappear without the sections knowing anything about it.
            View.render((view) => [
                (view == "WELCOME" && WelcomeScreen(store)),
                (view == "CODE" && CodeScreen(store)),
                (view == "SESSION" && SessionScreen(store)),
            ])
        ]),
        GuideDialog(store),
    ])();

    return [];
});