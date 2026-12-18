import {
  mdiAccountGroup,
  mdiAccountMultiple,
  mdiAccountStar,
  mdiAccountTie,
  mdiAlertCircle,
  mdiAnchor,
  mdiApi,
  mdiAtom,
  mdiAutoFix,
  mdiBadminton,
  mdiBasketball,
  mdiBell,
  mdiBike,
  mdiBookMusic,
  mdiBookOpenVariant,
  mdiBookmark,
  mdiBookshelf,
  mdiBrain,
  mdiBriefcase,
  mdiBrush,
  mdiBug,
  mdiBullhorn,
  mdiCakeVariant,
  mdiCalculator,
  mdiCalendar,
  mdiCalendarCheck,
  mdiCamera,
  mdiCardsPlaying,
  mdiCertificate,
  mdiCharity,
  mdiChartBar,
  mdiChartLine,
  mdiChat,
  mdiCheckDecagram,
  mdiChessKnight,
  mdiChip,
  mdiClipboardText,
  mdiClockOutline,
  mdiCloud,
  mdiCodeBraces,
  mdiCodeTags,
  mdiCoffee,
  mdiCog,
  mdiCompass,
  mdiCompassRose,
  mdiConsole,
  mdiConsoleLine,
  mdiCpu64Bit,
  mdiCreation,
  mdiCricket,
  mdiCrown,
  mdiDatabase,
  mdiDeskLamp,
  mdiDesktopTowerMonitor,
  mdiDiamondStone,
  mdiDiceMultiple,
  mdiDna,
  mdiDomain,
  mdiDoorOpen,
  mdiDramaMasks,
  mdiDraw,
  mdiDumbbell,
  mdiEarth,
  mdiEmail,
  mdiEye,
  mdiFileDocument,
  mdiFilmstrip,
  mdiFire,
  mdiFlag,
  mdiFlash,
  mdiFlask,
  mdiFolder,
  mdiFood,
  mdiForum,
  mdiFunctionVariant,
  mdiGamepadVariant,
  mdiGift,
  mdiGit,
  mdiGlasses,
  mdiGuitarAcoustic,
  mdiHammerWrench,
  mdiHandHeart,
  mdiHandshake,
  mdiHeadLightbulb,
  mdiHeadphones,
  mdiHeart,
  mdiHexagon,
  mdiHiking,
  mdiHome,
  mdiHumanMaleBoard,
  mdiImage,
  mdiInfinity,
  mdiKey,
  mdiLaptop,
  mdiLeaf,
  mdiLightbulb,
  mdiLock,
  mdiMagnet,
  mdiMapMarker,
  mdiMedal,
  mdiMemory,
  mdiMicrophone,
  mdiMicroscope,
  mdiMolecule,
  mdiMusic,
  mdiNewspaper,
  mdiNotebook,
  mdiOfficeBuilding,
  mdiPalette,
  mdiPartyPopper,
  mdiPen,
  mdiPencil,
  mdiPi,
  mdiPiano,
  mdiPiggyBank,
  mdiPin,
  mdiPizza,
  mdiPodiumGold,
  mdiPuzzle,
  mdiRadio,
  mdiRobot,
  mdiRocketLaunch,
  mdiRulerSquare,
  mdiRun,
  mdiSchool,
  mdiServer,
  mdiShieldCheck,
  mdiShimmer,
  mdiSigma,
  mdiSilverwareForkKnife,
  mdiSineWave,
  mdiSoccer,
  mdiSourceBranch,
  mdiSpeaker,
  mdiSprout,
  mdiStar,
  mdiStarFourPoints,
  mdiSwim,
  mdiTableTennis,
  mdiTarget,
  mdiTea,
  mdiTelescope,
  mdiTennis,
  mdiTent,
  mdiTestTube,
  mdiTheater,
  mdiTicket,
  mdiTranslate,
  mdiTrophy,
  mdiVideo,
  mdiVolleyball,
  mdiWeatherNight,
  mdiWeatherSunny,
  mdiWeb,
  mdiWhistle,
  mdiWifi,
  mdiWrench,
  mdiYoga,
} from '@mdi/js';
import {
  formatEmojiRoomIcon,
  formatMdiRoomIcon,
  parseRoomIcon,
} from '../../shared/roomIcons.mjs';

export type RoomIconCategoryId =
  | 'academics'
  | 'tech'
  | 'science'
  | 'campus'
  | 'arts'
  | 'sports'
  | 'clubs'
  | 'badges';

export interface RoomMdiIconItem {
  slug: string;
  path: string;
  label: string;
  category: RoomIconCategoryId;
  keywords: string;
}

export interface RoomEmojiItem {
  emoji: string;
  label: string;
  category: RoomIconCategoryId;
  keywords: string;
}

export const ROOM_ICON_CATEGORY_META: ReadonlyArray<{
  id: RoomIconCategoryId;
  label: string;
}> = [
  { id: 'academics', label: 'Academics & Study' },
  { id: 'tech', label: 'Tech & Coding' },
  { id: 'science', label: 'Science & Math' },
  { id: 'campus', label: 'People & Campus' },
  { id: 'arts', label: 'Arts & Media' },
  { id: 'sports', label: 'Sports & Fitness' },
  { id: 'clubs', label: 'Clubs & Social' },
  { id: 'badges', label: 'Symbols & Badges' },
];

type MdiDef = [slug: string, path: string, label: string, keywords: string];
type EmojiDef = [emoji: string, label: string, keywords: string];

function buildMdiCategory(
  category: RoomIconCategoryId,
  defs: readonly MdiDef[]
): RoomMdiIconItem[] {
  return defs.map(([slug, path, label, keywords]) => ({
    slug,
    path,
    label,
    category,
    keywords,
  }));
}

function buildEmojiCategory(
  category: RoomIconCategoryId,
  defs: readonly EmojiDef[]
): RoomEmojiItem[] {
  return defs.map(([emoji, label, keywords]) => ({
    emoji,
    label,
    category,
    keywords,
  }));
}

export const ROOM_MDI_ITEMS: readonly RoomMdiIconItem[] = [
  ...buildMdiCategory('academics', [
    ['school', mdiSchool, 'Graduation & School', 'college university class degree semester'],
    ['book-open-variant', mdiBookOpenVariant, 'Open Book', 'reading study textbook literature'],
    ['bookshelf', mdiBookshelf, 'Bookshelf', 'library subjects archive notes'],
    ['notebook', mdiNotebook, 'Notebook', 'notes journal syllabus binder'],
    ['pencil', mdiPencil, 'Pencil', 'write draft homework exam'],
    ['pen', mdiPen, 'Pen', 'writing essay assignment'],
    ['ruler-square', mdiRulerSquare, 'Geometry Ruler', 'architecture drawing engineering graphics'],
    ['calculator', mdiCalculator, 'Calculator', 'math finance accounting numbers'],
    ['certificate', mdiCertificate, 'Certificate', 'diploma award achievement course'],
    ['clipboard-text', mdiClipboardText, 'Clipboard', 'attendance checklist syllabus tasks'],
    ['file-document', mdiFileDocument, 'Document', 'paper pdf assignment report'],
    ['folder', mdiFolder, 'Folder', 'resources materials drives files'],
    ['lightbulb', mdiLightbulb, 'Idea Bulb', 'innovation project brainstorm'],
    ['brain', mdiBrain, 'Brain', 'ai ml psychology quiz thinking'],
    ['head-lightbulb', mdiHeadLightbulb, 'Smart Idea', 'research innovation seminar'],
    ['glasses', mdiGlasses, 'Study Glasses', 'reading focus nerd library'],
    ['desk-lamp', mdiDeskLamp, 'Desk Lamp', 'late night study hostel dorm'],
    ['human-male-board', mdiHumanMaleBoard, 'Lecture Board', 'teacher professor classroom seminar'],
    ['translate', mdiTranslate, 'Languages', 'linguistics english foreign language'],
    ['bookmark', mdiBookmark, 'Bookmark', 'important pinned reading chapter'],
  ]),
  ...buildMdiCategory('tech', [
    ['laptop', mdiLaptop, 'Laptop', 'cse it computer coding hackathon'],
    ['desktop-tower-monitor', mdiDesktopTowerMonitor, 'Desktop Lab', 'computer lab workstation pc'],
    ['code-tags', mdiCodeTags, 'Code Tags', 'coding programming html web dev software'],
    ['code-braces', mdiCodeBraces, 'Code Braces', 'javascript json backend coding'],
    ['console', mdiConsole, 'Console', 'terminal shell cli devops'],
    ['console-line', mdiConsoleLine, 'Terminal Prompt', 'terminal bash cli command shell'],
    ['database', mdiDatabase, 'Database', 'sql dbms data storage'],
    ['server', mdiServer, 'Server', 'cloud backend infrastructure network'],
    ['cloud', mdiCloud, 'Cloud', 'aws cloud computing distributed'],
    ['chip', mdiChip, 'Microchip', 'vlsi embedded electronics hardware'],
    ['cpu-64-bit', mdiCpu64Bit, 'Processor', 'architecture microprocessor systems'],
    ['robot', mdiRobot, 'Robotics & AI', 'robotics automation ai bot'],
    ['web', mdiWeb, 'Web & Internet', 'website browser frontend network'],
    ['bug', mdiBug, 'Debug', 'testing qa cybersecurity bug bounty'],
    ['git', mdiGit, 'Git', 'version control open source repo'],
    ['source-branch', mdiSourceBranch, 'Branch', 'git github coding workflow'],
    ['api', mdiApi, 'API', 'backend integration services'],
    ['memory', mdiMemory, 'Memory RAM', 'hardware circuits digital logic'],
    ['wifi', mdiWifi, 'Wireless', 'networking iot signal'],
    ['rocket-launch', mdiRocketLaunch, 'Launch', 'startup aerospace project release'],
  ]),
  ...buildMdiCategory('science', [
    ['flask', mdiFlask, 'Chemistry Flask', 'lab chemistry experiment practical'],
    ['test-tube', mdiTestTube, 'Test Tube', 'biotech lab assay science'],
    ['microscope', mdiMicroscope, 'Microscope', 'biology medicine research pathology'],
    ['atom', mdiAtom, 'Atom', 'physics nuclear quantum science'],
    ['dna', mdiDna, 'DNA Helix', 'genetics biology bioinformatics'],
    ['molecule', mdiMolecule, 'Molecule', 'organic chemistry bonds'],
    ['magnet', mdiMagnet, 'Magnet', 'electromagnetism physics lab'],
    ['telescope', mdiTelescope, 'Telescope', 'astronomy space astrophysics'],
    ['sine-wave', mdiSineWave, 'Sine Wave', 'signals dsp electronics calculus'],
    ['chart-line', mdiChartLine, 'Line Chart', 'analytics statistics economics'],
    ['chart-bar', mdiChartBar, 'Bar Chart', 'data science metrics finance'],
    ['function-variant', mdiFunctionVariant, 'Math Function', 'calculus algebra equations'],
    ['sigma', mdiSigma, 'Sigma Sum', 'mathematics statistics summation'],
    ['pi', mdiPi, 'Pi Symbol', 'math geometry trigonometry'],
    ['compass', mdiCompass, 'Drafting Compass', 'geometry civil survey mechanical'],
    ['earth', mdiEarth, 'Earth', 'geography environment geology global'],
    ['leaf', mdiLeaf, 'Leaf', 'botany sustainability green eco'],
    ['sprout', mdiSprout, 'Sprout', 'agriculture growth biology'],
    ['weather-sunny', mdiWeatherSunny, 'Sunny', 'daytime morning outdoor'],
    ['weather-night', mdiWeatherNight, 'Night', 'evening batch astronomy night'],
  ]),
  ...buildMdiCategory('campus', [
    ['account-group', mdiAccountGroup, 'Group', 'team squad class club members'],
    ['account-multiple', mdiAccountMultiple, 'Pair & Buddies', 'study partners classmates'],
    ['account-tie', mdiAccountTie, 'Placement & Formal', 'interview career placement council'],
    ['account-star', mdiAccountStar, 'Captains & Leads', 'core committee mentor lead'],
    ['domain', mdiDomain, 'Campus Building', 'department institute college'],
    ['office-building', mdiOfficeBuilding, 'Academic Block', 'building wing hostel tower'],
    ['home', mdiHome, 'Home & Hostel', 'dorm pg flatmates house'],
    ['door-open', mdiDoorOpen, 'Classroom Door', 'room hall lecture open'],
    ['key', mdiKey, 'Access Key', 'admin core private invite'],
    ['bullhorn', mdiBullhorn, 'Announcements', 'broadcast notice PR events'],
    ['forum', mdiForum, 'Discussion Forum', 'debate mun council seminar'],
    ['chat', mdiChat, 'Chat', 'discussion group talk'],
    ['email', mdiEmail, 'Mail', 'newsletter updates official'],
    ['bell', mdiBell, 'Alerts', 'reminders schedule deadlines'],
    ['pin', mdiPin, 'Pinned', 'important notice board'],
    ['map-marker', mdiMapMarker, 'Location', 'venue lab room field trip'],
    ['calendar', mdiCalendar, 'Timetable', 'schedule semester batch'],
    ['calendar-check', mdiCalendarCheck, 'Attendance', 'present schedule checked'],
    ['clock-outline', mdiClockOutline, 'Slot & Timing', 'morning shift evening batch'],
    ['briefcase', mdiBriefcase, 'Career & Internships', 'entrepreneurship consulting'],
  ]),
  ...buildMdiCategory('arts', [
    ['music', mdiMusic, 'Music', 'band choir singing acoustic'],
    ['headphones', mdiHeadphones, 'Audio & Lo-fi', 'podcast dj listening'],
    ['guitar-acoustic', mdiGuitarAcoustic, 'Guitar', 'jam session acoustic music'],
    ['piano', mdiPiano, 'Keyboard & Piano', 'classical instrumental'],
    ['microphone', mdiMicrophone, 'Mic & Singing', 'karaoke stage podcast debate'],
    ['palette', mdiPalette, 'Art Palette', 'painting fine arts design'],
    ['brush', mdiBrush, 'Paint Brush', 'sketching canvas mural'],
    ['draw', mdiDraw, 'Calligraphy & Draw', 'illustration graphic design'],
    ['camera', mdiCamera, 'Photography', 'shutter lens photo club'],
    ['video', mdiVideo, 'Filmmaking', 'videography editing reels'],
    ['filmstrip', mdiFilmstrip, 'Cinema', 'movie club screening'],
    ['theater', mdiTheater, 'Stage & Theater', 'auditorium drama performance'],
    ['drama-masks', mdiDramaMasks, 'Drama Club', 'acting improv theatre'],
    ['creation', mdiCreation, 'Creative', 'design aesthetics magic'],
    ['auto-fix', mdiAutoFix, 'Magic Wand', 'vfx editing creative'],
    ['image', mdiImage, 'Gallery', 'posters graphics media'],
    ['book-music', mdiBookMusic, 'Sheet Music', 'composition lyrics choir'],
    ['speaker', mdiSpeaker, 'Sound Crew', 'audio tech concert'],
    ['radio', mdiRadio, 'Campus Radio', 'broadcast podcast media'],
    ['newspaper', mdiNewspaper, 'Editorial & Press', 'magazine journalism newsletter'],
  ]),
  ...buildMdiCategory('sports', [
    ['basketball', mdiBasketball, 'Basketball', 'hoops court varsity'],
    ['soccer', mdiSoccer, 'Football / Soccer', 'pitch goal match'],
    ['cricket', mdiCricket, 'Cricket', 'bat ball pitch nets'],
    ['tennis', mdiTennis, 'Tennis', 'racket court match'],
    ['badminton', mdiBadminton, 'Badminton', 'shuttlecock court indoor'],
    ['volleyball', mdiVolleyball, 'Volleyball', 'net spike beach'],
    ['table-tennis', mdiTableTennis, 'Table Tennis', 'ping pong indoor paddle'],
    ['chess-knight', mdiChessKnight, 'Chess', 'board strategy tournament'],
    ['dumbbell', mdiDumbbell, 'Gym & Weights', 'fitness strength workout'],
    ['run', mdiRun, 'Athletics & Run', 'track marathon sprint'],
    ['bike', mdiBike, 'Cycling', 'bicycle ride morning club'],
    ['swim', mdiSwim, 'Swimming', 'pool aquatics lap'],
    ['yoga', mdiYoga, 'Yoga & Wellness', 'meditation stretch mindfulness'],
    ['hiking', mdiHiking, 'Trekking & Hiking', 'outdoors trail adventure'],
    ['trophy', mdiTrophy, 'Trophy', 'championship tournament winner'],
    ['medal', mdiMedal, 'Medal', 'prize award podium'],
    ['podium-gold', mdiPodiumGold, 'Podium', 'rankings leaderboard finals'],
    ['whistle', mdiWhistle, 'Coach & Practice', 'referee drill training'],
  ]),
  ...buildMdiCategory('clubs', [
    ['coffee', mdiCoffee, 'Coffee & Hangout', 'cafe break meetup'],
    ['tea', mdiTea, 'Chai & Tea', 'tea break lounge'],
    ['pizza', mdiPizza, 'Pizza Social', 'party fest food'],
    ['food', mdiFood, 'Snacks & Mess', 'canteen dining hangout'],
    ['silverware-fork-knife', mdiSilverwareForkKnife, 'Culinary & Dining', 'cooking mess club'],
    ['gamepad-variant', mdiGamepadVariant, 'Gaming & Esports', 'console controller video games'],
    ['cards-playing', mdiCardsPlaying, 'Card Games', 'poker uno bridge club'],
    ['dice-multiple', mdiDiceMultiple, 'Board Games', 'dnd tabletop dice'],
    ['puzzle', mdiPuzzle, 'Puzzle & Quiz', 'logic trivia escape'],
    ['party-popper', mdiPartyPopper, 'Events & Fest', 'cultural celebration party'],
    ['cake-variant', mdiCakeVariant, 'Celebration', 'birthday bake social'],
    ['gift', mdiGift, 'Exchange & Prizes', 'giveaway fest'],
    ['handshake', mdiHandshake, 'Partnership', 'networking volunteering'],
    ['heart', mdiHeart, 'Community', 'care support wellness'],
    ['hand-heart', mdiHandHeart, 'Volunteering', 'nss social service outreach'],
    ['charity', mdiCharity, 'Charity & NGO', 'fundraiser drive care'],
    ['piggy-bank', mdiPiggyBank, 'Finance & Treasury', 'budget economics investing'],
    ['tent', mdiTent, 'Camping', 'retreat fest outdoors'],
    ['hammer-wrench', mdiHammerWrench, 'Maker & Workshop', 'diy craft hardware'],
    ['cog', mdiCog, 'Operations', 'logistics mechanical settings'],
  ]),
  ...buildMdiCategory('badges', [
    ['star', mdiStar, 'Star', 'featured favorite top'],
    ['star-four-points', mdiStarFourPoints, 'Spark Star', 'special highlight ace'],
    ['shimmer', mdiShimmer, 'Shimmer', 'sparkles shine fest'],
    ['fire', mdiFire, 'Fire', 'streak hot hype energy'],
    ['flash', mdiFlash, 'Lightning', 'fast energy sprint'],
    ['crown', mdiCrown, 'Crown', 'captain lead vip top'],
    ['shield-check', mdiShieldCheck, 'Shield', 'verified official security'],
    ['flag', mdiFlag, 'Flag', 'ctf milestone checkpoint'],
    ['target', mdiTarget, 'Target', 'goal focus aim'],
    ['diamond-stone', mdiDiamondStone, 'Diamond', 'gem elite premium'],
    ['infinity', mdiInfinity, 'Infinity', 'loop forever math'],
    ['check-decagram', mdiCheckDecagram, 'Verified Badge', 'official approved batch'],
    ['alert-circle', mdiAlertCircle, 'Important', 'priority urgent notice'],
    ['lock', mdiLock, 'Private', 'invite only closed group'],
    ['eye', mdiEye, 'Watchlist', 'observer audit'],
    ['hexagon', mdiHexagon, 'Hexagon', 'hive node squad'],
    ['compass-rose', mdiCompassRose, 'Compass Rose', 'direction explore'],
    ['wrench', mdiWrench, 'Wrench', 'maintenance tools workshop'],
    ['anchor', mdiAnchor, 'Anchor', 'steady core maritime'],
    ['ticket', mdiTicket, 'Pass & Ticket', 'event entry pass'],
  ]),
];

export const ROOM_EMOJI_ITEMS: readonly RoomEmojiItem[] = [
  ...buildEmojiCategory('academics', [
    ['🎓', 'Graduation Cap', 'college degree semester class'],
    ['📚', 'Books', 'study subjects library'],
    ['📖', 'Open Book', 'reading chapter textbook'],
    ['📝', 'Memo & Notes', 'exam writing assignment'],
    ['✏️', 'Pencil', 'homework draft notes'],
    ['📓', 'Notebook', 'journal lecture notes'],
    ['📐', 'Triangular Ruler', 'geometry graphics drafting'],
    ['🧮', 'Abacus', 'math calculation finance'],
    ['🏫', 'School Building', 'campus classroom department'],
    ['🧑‍🏫', 'Teacher', 'lecture mentor professor'],
    ['💡', 'Light Bulb', 'idea project innovation'],
    ['🧠', 'Brain', 'ai quiz study smart'],
    ['📌', 'Pushpin', 'pinned important schedule'],
    ['🗂️', 'Card Index', 'folders syllabus archive'],
    ['📅', 'Calendar', 'timetable batch schedule'],
    ['⏰', 'Alarm Clock', 'morning class deadline'],
    ['🏆', 'Trophy', 'topper award competition'],
    ['🥇', 'First Place', 'rank gold winner'],
  ]),
  ...buildEmojiCategory('tech', [
    ['💻', 'Laptop', 'coding cse computer lab'],
    ['🖥️', 'Desktop', 'workstation lab monitor'],
    ['⌨️', 'Keyboard', 'programming typing dev'],
    ['🖱️', 'Mouse', 'computer design cad'],
    ['🤖', 'Robot', 'ai robotics automation'],
    ['⚙️', 'Gear', 'engineering mechanical settings'],
    ['🔧', 'Wrench', 'tools workshop fix'],
    ['🛠️', 'Hammer & Wrench', 'makerspace build dev'],
    ['📡', 'Satellite Dish', 'telecom signals wireless'],
    ['🌐', 'Globe Network', 'web internet cloud'],
    ['🔌', 'Electric Plug', 'power circuits electronics'],
    ['💾', 'Floppy Disk', 'data storage legacy'],
    ['📱', 'Smartphone', 'mobile app android ios'],
    ['🚀', 'Rocket', 'startup launch aerospace'],
    ['🛰️', 'Satellite', 'space orbital comms'],
    ['🐛', 'Bug', 'debugging qa coding'],
    ['🔐', 'Locked Key', 'cybersecurity crypto auth'],
    ['⚡', 'High Voltage', 'electrical fast energy'],
  ]),
  ...buildEmojiCategory('science', [
    ['🔬', 'Microscope', 'biology lab research'],
    ['🧪', 'Test Tube', 'chemistry experiment lab'],
    ['🧬', 'DNA', 'genetics biotech life science'],
    ['⚛️', 'Atom', 'physics quantum chemistry'],
    ['🔭', 'Telescope', 'astronomy space club'],
    ['🧲', 'Magnet', 'physics electromagnetism'],
    ['📊', 'Bar Chart', 'data science statistics'],
    ['📈', 'Chart Increasing', 'analytics economics growth'],
    ['🌍', 'Globe', 'geography earth environment'],
    ['🌱', 'Seedling', 'eco botany green'],
    ['🌿', 'Herb', 'nature sustainability'],
    ['🌳', 'Tree', 'environment campus forest'],
    ['☀️', 'Sun', 'morning batch bright'],
    ['🌙', 'Crescent Moon', 'evening batch night'],
    ['⛈️', 'Storm Cloud', 'weather atmosphere'],
    ['🌊', 'Wave', 'ocean fluid dynamics'],
    ['🌋', 'Volcano', 'geology earth science'],
    ['❄️', 'Snowflake', 'winter chill'],
  ]),
  ...buildEmojiCategory('campus', [
    ['👥', 'Group', 'members squad classmates'],
    ['🤝', 'Handshake', 'partners team club'],
    ['🏛️', 'Classical Building', 'law senate institute'],
    ['🏢', 'Office Building', 'department block'],
    ['🏠', 'House', 'hostel home roomies'],
    ['🚪', 'Door', 'classroom room entrance'],
    ['🔑', 'Key', 'invite access private'],
    ['📣', 'Megaphone', 'announcements events'],
    ['💬', 'Speech Balloon', 'chat forum debate'],
    ['🔔', 'Bell', 'notifications reminders'],
    ['📍', 'Round Pushpin', 'location venue meetup'],
    ['🧭', 'Compass', 'orientation guide explore'],
    ['💼', 'Briefcase', 'placement career internship'],
    ['📋', 'Clipboard', 'attendance roster'],
    ['🪪', 'ID Card', 'student badge pass'],
    ['✅', 'Check Mark', 'approved verified done'],
    ['🛡️', 'Shield', 'council safety mod'],
    ['👑', 'Crown', 'captain lead cr'],
  ]),
  ...buildEmojiCategory('arts', [
    ['🎵', 'Musical Note', 'music club choir'],
    ['🎶', 'Musical Notes', 'band jamming melody'],
    ['🎧', 'Headphones', 'audio lofi dj'],
    ['🎸', 'Guitar', 'rock acoustic band'],
    ['🎹', 'Musical Keyboard', 'piano synth'],
    ['🎤', 'Microphone', 'singing karaoke standup'],
    ['🎨', 'Artist Palette', 'painting fine arts'],
    ['🖌️', 'Paintbrush', 'sketch illustration'],
    ['📷', 'Camera', 'photography lens'],
    ['🎬', 'Clapper Board', 'film movie drama'],
    ['🎭', 'Performing Arts', 'theatre drama acting'],
    ['✨', 'Sparkles', 'creative magic highlight'],
    ['🪄', 'Magic Wand', 'design editing'],
    ['📻', 'Radio', 'campus radio audio'],
    ['📺', 'Television', 'media broadcast screening'],
    ['📰', 'Newspaper', 'press editorial magazine'],
    ['🪩', 'Mirror Ball', 'dance prom fest'],
    ['🎙️', 'Studio Mic', 'podcast debate'],
  ]),
  ...buildEmojiCategory('sports', [
    ['🏀', 'Basketball', 'hoops varsity'],
    ['⚽', 'Soccer Ball', 'football match'],
    ['🏏', 'Cricket', 'bat ball pitch'],
    ['🎾', 'Tennis', 'racket court'],
    ['🏸', 'Badminton', 'shuttle indoor'],
    ['🏐', 'Volleyball', 'court net'],
    ['🏓', 'Ping Pong', 'table tennis'],
    ['♟️', 'Chess Pawn', 'chess board strategy'],
    ['🏋️', 'Weight Lifter', 'gym fitness workout'],
    ['🏃', 'Runner', 'track athletics sprint'],
    ['🚴', 'Cyclist', 'cycling ride'],
    ['🏊', 'Swimmer', 'swimming pool'],
    ['🧘', 'Lotus Yoga', 'wellness meditation'],
    ['🥾', 'Hiking Boot', 'trekking trail'],
    ['🎖️', 'Military Medal', 'honor tournament'],
    ['🥊', 'Boxing Glove', 'martial arts fitness'],
    ['⛳', 'Flag in Hole', 'golf outdoor'],
    ['🏹', 'Bow and Arrow', 'archery target'],
  ]),
  ...buildEmojiCategory('clubs', [
    ['☕', 'Hot Beverage', 'coffee cafe study'],
    ['🍵', 'Teacup', 'chai matcha break'],
    ['🍕', 'Pizza', 'social party snack'],
    ['🍔', 'Burger', 'food hangout'],
    ['🍜', 'Noodles', 'hostel late night'],
    ['🧁', 'Cupcake', 'bakery birthday'],
    ['🎮', 'Video Game', 'esports gaming'],
    ['🕹️', 'Joystick', 'arcade retro games'],
    ['🎲', 'Game Die', 'board games dnd'],
    ['🧩', 'Puzzle Piece', 'quiz logic club'],
    ['🃏', 'Joker Card', 'card games'],
    ['🎉', 'Party Popper', 'fest celebration'],
    ['🎂', 'Birthday Cake', 'celebration'],
    ['🎁', 'Wrapped Gift', 'secret santa prizes'],
    ['❤️', 'Red Heart', 'community care'],
    ['🫶', 'Heart Hands', 'friends support'],
    ['🏕️', 'Camping', 'retreat outdoors'],
    ['✈️', 'Airplane', 'travel exchange trip'],
  ]),
  ...buildEmojiCategory('badges', [
    ['⭐', 'Star', 'favorite top'],
    ['🌟', 'Glowing Star', 'featured ace'],
    ['🔥', 'Fire', 'streak hype energy'],
    ['💥', 'Collision', 'impact power'],
    ['💎', 'Gem Stone', 'elite diamond'],
    ['♾️', 'Infinity', 'forever loop'],
    ['🚩', 'Triangular Flag', 'ctf checkpoint'],
    ['🎯', 'Bullseye', 'target goal focus'],
    ['🔮', 'Crystal Ball', 'future mystery'],
    ['🧿', 'Nazar Amulet', 'charm luck'],
    ['💠', 'Diamond Dot', 'badge jewel'],
    ['🔶', 'Orange Diamond', 'tag orange'],
    ['🔷', 'Blue Diamond', 'tag blue'],
    ['🟣', 'Purple Circle', 'purple dot'],
    ['🟢', 'Green Circle', 'green dot'],
    ['🔵', 'Blue Circle', 'blue dot'],
    ['🟠', 'Orange Circle', 'orange dot'],
    ['🔴', 'Red Circle', 'red dot'],
  ]),
];

export const MDI_PATH_BY_SLUG: Record<string, string> = Object.fromEntries(
  ROOM_MDI_ITEMS.map((item) => [item.slug, item.path])
);

const MDI_ITEM_BY_SLUG = new Map<string, RoomMdiIconItem>(
  ROOM_MDI_ITEMS.map((item) => [item.slug, item])
);

const EMOJI_ITEM_BY_CHAR = new Map<string, RoomEmojiItem>(
  ROOM_EMOJI_ITEMS.map((item) => [item.emoji, item])
);

export function getRoomIconLabel(icon: string | null | undefined): string {
  const parsed = parseRoomIcon(icon);
  if (!parsed) return 'Default icon';
  if (parsed.kind === 'mdi') {
    return MDI_ITEM_BY_SLUG.get(parsed.slug)?.label ?? parsed.slug;
  }
  const entry = EMOJI_ITEM_BY_CHAR.get(parsed.emoji);
  return entry ? `${entry.emoji} ${entry.label}` : parsed.emoji;
}

export function getRoomIconToken(
  kind: 'mdi' | 'emoji',
  value: string
): string {
  return kind === 'mdi'
    ? formatMdiRoomIcon(value)
    : formatEmojiRoomIcon(value);
}

function matchesTokens(haystack: string, tokens: string[]): boolean {
  for (const token of tokens) {
    if (!haystack.includes(token)) return false;
  }
  return true;
}

export function searchRoomMdiIcons(query: string): RoomMdiIconItem[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [...ROOM_MDI_ITEMS];
  return ROOM_MDI_ITEMS.filter((item) => {
    const haystack = `${item.label} ${item.slug.replace(/-/g, ' ')} ${item.keywords} ${item.category}`.toLowerCase();
    return matchesTokens(haystack, tokens);
  });
}

export function searchRoomEmojis(query: string): RoomEmojiItem[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [...ROOM_EMOJI_ITEMS];
  return ROOM_EMOJI_ITEMS.filter((item) => {
    const haystack = `${item.emoji} ${item.label} ${item.keywords} ${item.category}`.toLowerCase();
    return matchesTokens(haystack, tokens);
  });
}
