import {withStore} from '../util/useValue.js';
import {buildUI} from '../util/buildUI.js';
import {MakeAppStore} from '../stores/appStore.js';
import {WelcomeScreen} from './welcome.js';
import {SessionScreen} from './session.js';
import {GuideDialog} from './guide.js';

// Outermost component: creates the one app store and mounts everything into
// #app. The store is passed down as a prop (siblings share one long-lived
// instance), while the withStore key also makes it available via useStore().
export const PageLayout = withStore("appStore", MakeAppStore, ({store}) => {
    buildUI("app", [
        WelcomeScreen(store),
        SessionScreen(store),
        GuideDialog(store),
    ])();
    return [];
});