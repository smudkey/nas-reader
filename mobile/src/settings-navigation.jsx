import {createRoot} from 'react-dom/client';
import MobileNav from './MobileNav.jsx';

createRoot(document.getElementById('settings-navigation')).render(<MobileNav active="settings"/>);
