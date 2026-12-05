// icons.jsx — minimal stroke icons, 24x24 viewBox. color via currentColor.

const Icon = ({ children, size = 22, stroke = 1.6, color = 'currentColor', style }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round"
    style={style}>{children}</svg>
);

const IconHome = (p) => <Icon {...p}><path d="M3 10.5l9-7 9 7V20a1 1 0 01-1 1h-5v-6h-6v6H4a1 1 0 01-1-1z"/></Icon>;
const IconList = (p) => <Icon {...p}><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></Icon>;
const IconInbox = (p) => <Icon {...p}><path d="M3 13h5l2 3h4l2-3h5M3 13l3-8h12l3 8M3 13v6a1 1 0 001 1h16a1 1 0 001-1v-6"/></Icon>;
const IconUsers = (p) => <Icon {...p}><circle cx="9" cy="8" r="3.5"/><path d="M3 20c.6-3.2 3.3-5 6-5s5.4 1.8 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 13.5c2.1 0 3.9 1.2 4.5 3.5"/></Icon>;
const IconDots = (p) => <Icon {...p}><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></Icon>;
const IconChevron = (p) => <Icon {...p}><path d="M9 6l6 6-6 6"/></Icon>;
const IconChevronLeft = (p) => <Icon {...p}><path d="M15 6l-6 6 6 6"/></Icon>;
const IconChevronDown = (p) => <Icon {...p}><path d="M6 9l6 6 6-6"/></Icon>;
const IconPlus = (p) => <Icon {...p}><path d="M12 5v14M5 12h14"/></Icon>;
const IconCheck = (p) => <Icon {...p}><path d="M5 12.5l4 4 10-10"/></Icon>;
const IconX = (p) => <Icon {...p}><path d="M6 6l12 12M6 18L18 6"/></Icon>;
const IconSearch = (p) => <Icon {...p}><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></Icon>;
const IconBell = (p) => <Icon {...p}><path d="M6 16V11a6 6 0 1112 0v5l1.5 2h-15L6 16z"/><path d="M10 20a2 2 0 004 0"/></Icon>;

// category icons
const IconCar = (p) => <Icon {...p}><path d="M3 13l2-5a2 2 0 012-1.3h10a2 2 0 012 1.3l2 5M5 13h14v5h-2v2h-3v-2H8v2H5v-2H3v-5h2z"/><circle cx="7.5" cy="15.5" r=".8" fill="currentColor"/><circle cx="16.5" cy="15.5" r=".8" fill="currentColor"/></Icon>;
const IconBed = (p) => <Icon {...p}><path d="M3 18v-8M3 18h18M21 18v-4a3 3 0 00-3-3H9v3M3 14h18"/><circle cx="7" cy="10" r="2"/></Icon>;
const IconMeal = (p) => <Icon {...p}><path d="M7 3v8a2 2 0 002 2v8M11 3v5a2 2 0 01-2 2M15 3c-1 3-1 6 0 8v10"/></Icon>;
const IconSupplies = (p) => <Icon {...p}><path d="M14 3l7 7-8 8H6v-7l8-8z"/><path d="M10 7l7 7"/></Icon>;
const IconWifi = (p) => <Icon {...p}><path d="M2 9a17 17 0 0120 0M5 13a12 12 0 0114 0M8.5 16.5a7 7 0 017 0"/><circle cx="12" cy="20" r="1" fill="currentColor"/></Icon>;
const IconCalendar = (p) => <Icon {...p}><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></Icon>;
const IconReceipt = (p) => <Icon {...p}><path d="M6 3v18l2-1.5 2 1.5 2-1.5 2 1.5 2-1.5 2 1.5V3l-2 1.5L14 3l-2 1.5L10 3 8 4.5 6 3z"/><path d="M9 8h6M9 12h6M9 16h4"/></Icon>;
const IconPlane = (p) => <Icon {...p}><path d="M3 13l6-2 3-8 2 .5-1.5 6.5 6-1.5 2 1-7 4.5.5 4-2 .5L10 13l-5.5 2-1.5-1z"/></Icon>;
const IconWallet = (p) => <Icon {...p}><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M17 15h2"/></Icon>;
const IconCamera = (p) => <Icon {...p}><path d="M4 8a2 2 0 012-2h2l1.5-2h5L16 6h2a2 2 0 012 2v10a2 2 0 01-2 2H6a2 2 0 01-2-2V8z"/><circle cx="12" cy="13" r="3.5"/></Icon>;
const IconClock = (p) => <Icon {...p}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></Icon>;
const IconUser = (p) => <Icon {...p}><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20c.8-3.5 4-5.5 7.5-5.5S18.7 16.5 19.5 20"/></Icon>;
const IconTeam = (p) => <Icon {...p}><circle cx="8" cy="10" r="3"/><path d="M3 19c.5-3 2.6-4.5 5-4.5s4.5 1.5 5 4.5"/><circle cx="17" cy="8" r="2.5"/><path d="M15 15c2 0 4 1 4.5 4"/></Icon>;
const IconSettings = (p) => <Icon {...p}><circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2 12h2M20 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/></Icon>;
const IconDownload = (p) => <Icon {...p}><path d="M12 4v12M7 11l5 5 5-5M5 20h14"/></Icon>;
const IconFile = (p) => <Icon {...p}><path d="M7 3h8l5 5v12a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z"/><path d="M14 3v5h5"/></Icon>;
const IconArrowRight = (p) => <Icon {...p}><path d="M5 12h14M13 6l6 6-6 6"/></Icon>;
const IconPin = (p) => <Icon {...p}><path d="M12 21s-7-7-7-12a7 7 0 0114 0c0 5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/></Icon>;

const CATEGORY_ICON = {
  car: IconCar, bed: IconBed, meal: IconMeal, supplies: IconSupplies, wifi: IconWifi, dots: IconDots,
};

Object.assign(window, {
  Icon, IconHome, IconList, IconInbox, IconUsers, IconDots, IconChevron, IconChevronLeft, IconChevronDown,
  IconPlus, IconCheck, IconX, IconSearch, IconBell, IconCar, IconBed, IconMeal, IconSupplies, IconWifi,
  IconCalendar, IconReceipt, IconPlane, IconWallet, IconCamera, IconClock, IconUser, IconTeam,
  IconSettings, IconDownload, IconFile, IconArrowRight, IconPin, CATEGORY_ICON,
});
