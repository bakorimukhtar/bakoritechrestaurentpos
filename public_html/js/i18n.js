/**
 * HopeDrop Public Website Multilingual Engine (English <-> Hausa)
 * Automatically injects an EN | HA switcher into every public page header
 * and translates text nodes & input placeholders losslessly with localStorage persistence.
 */
(() => {
  const STORAGE_KEY = 'hd_public_lang';
  const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim();

  // Exact normalized English -> Hausa dictionary covering all public pages
  const HA = {
    // Navigation & Global Actions
    'Home': 'Gida',
    'How it works': 'Yadda yake aiki',
    'The Initiative': 'Game da Shirin',
    'Scorecard': 'Katin Maki',
    'Badge': 'Katin Shiga',
    'Participant Badge': 'Katin Shiga na Ɗan Wasa',
    'Find Badge': 'Nemo Katin Shiga',
    'Leaderboard': 'Jerin Gwaraza',
    'Top 100 Leaderboard': 'Jerin Gwaraza 100',
    'Support': 'Tallafawa',
    'Support the Initiative': 'Tallafawa Shirin',
    'Support the Initiative →': 'Tallafawa Shirin →',
    'Support the initiative': 'Tallafawa Shirin',
    'Sign in': 'Shiga',
    'Sign In': 'Shiga',
    'Join now': 'Yi Rajista',
    'Join Now': 'Yi Rajista',
    'Join / Sign in': 'Yi Rajista / Shiga',
    'View leaderboard': 'Duba Jerin Gwaraza',
    '← Back to Home': '← Koma Gida',
    '← Back to HopeDrop': '← Koma HopeDrop',
    '← Return to Homepage': '← Koma Babban Shafi',
    'Back to Home': 'Koma Gida',
    'Copy': 'Kwafa',
    'Copy Link': 'Kwafi Hanyar Haɗi',
    'Show': 'Nuna',
    'Hide': 'Ɓoye',
    'Select State': 'Zaɓi Jiha',
    'Select State first': 'Zaɓi Jiha tukuna',
    'Select LGA': 'Zaɓi Ƙaramar Hukuma',
    'Select LGA first': 'Zaɓi Ƙaramar Hukuma tukuna',
    'Select Ward': 'Zaɓi Mazaba (Ward)',
    'State': 'Jiha',
    'LGA': 'Ƙaramar Hukuma',
    'Ward': 'Mazaba (Ward)',

    // Homepage Hero & Portrait
    'Renewed Hope Digital Enlightenment Challenge': 'Gasar Wayar da Kai ta Dijital ta Renewed Hope',
    'Explore the record.': 'Bincika ayyukan ci gaba.',
    'Compete weekly.': 'Yi gasa kowane mako.',
    'Win real rewards.': 'Ci kyaututtuka na gaske.',
    'HopeDrop is the official mobile-first trivia initiative of the APC and the Tinubu–Shettima administration. Answer short daily questions on national projects, policies and achievements, learn the verified facts behind every round, share your scorecard and climb the weekly leaderboard.': 'HopeDrop shiri ne na gasar tambayoyi ta wayar hannu don sanar da al’umma ayyuka, manufofi da nasarorin gwamnatin Tinubu–Shettima. Amsa gajerun tambayoyin yau da kullum, koyi sahihan bayanai, raba katin makinka kuma hau jerin gwarazan mako.',
    'Daily Timed Drops': 'Tambayoyin Yau da Kullum',
    'Short rounds with a clear fact card after every answer.': 'Gajerun zagaye tare da bayanin gaskiya bayan kowace amsa.',
    'Weekly Rewards': 'Kyaututtukan Mako',
    'Top performers across all 36 States & FCT win prizes.': 'Gwarazan kowane mako suna lashe kyaututtuka na musamman.',
    'Built for Mobile': 'An Gina don Wayar Hannu',
    'Fast, lightweight and easy to share on WhatsApp, Facebook & X.': 'Mai sauri, baya cin data da yawa kuma mai sauƙin rabawa a WhatsApp, Facebook da X.',
    'President Bola Ahmed Tinubu': 'Shugaban Ƙasa Bola Ahmed Tinubu',
    'Vice President Kashim Shettima': 'Mataimakin Shugaban Ƙasa Kashim Shettima',
    'Federal Republic of Nigeria': 'Tarayyar Najeriya',
    'Live in Katsina State': 'Yana Aiki a Jihar Katsina',
    'Expanding nationwide': 'Yana faɗaɗa zuwa sauran jihohi',

    // Weekly Prize Showcase
    'Weekly Rewards Pool': 'Kyaututtukan Wannan Makon',
    'Grand weekly reward': 'Babbar kyautar mako',
    'Grand Weekly Reward': 'Babbar Kyautar Mako',
    'Brand-New Motorcycles': 'Sabbin Babura',
    'Top-ranked weekly champions and state leaders.': 'Don zakarun mako da gwarazan jihohi.',
    'Cash reward': 'Kyautar kuɗi',
    'Weekly Cash Prizes': 'Kyaututtukan Kuɗi na Mako',
    'Paid out to top performers on the national and state boards.': 'Ana biyan gwaraza da suka yi zarra a kowane mako.',
    'Smartphone reward': 'Kyautar waya',
    'Apple iPhones': 'Wayoyin Apple iPhone',
    'Weekly smartphone prizes for leading players.': 'Kyaututtukan wayoyin zamani ga gwarazan mako.',
    'Tech reward': 'Kyautar fasaha',
    'Laptops': 'Kwamfutocin Laptop',
    'Rewards for consistent high scorers every cycle.': 'Kyauta ga masu yawan maki a kowane zagaye.',
    'Samsung Galaxy Ultra': 'Samsung Galaxy Ultra',
    'Premium smartphone prizes for top national performers.': 'Manyan wayoyin zamani ga zakarun gasar.',
    'Samsung Galaxy Smartphones': 'Wayoyin Samsung Galaxy',
    'Weekly smartphone prizes across top national and state tiers.': 'Kyaututtukan wayoyi ga gwarazan mako.',
    'Tablets': 'Kwamfutocin Tablet',
    'Rewards for rising players climbing the weekly board.': 'Kyauta ga masu tasowa a jerin gwaraza.',
    'Motorcycles': 'Babura',
    'Cash Prizes': 'Kyautar Kuɗi',
    'Galaxy Ultra': 'Galaxy Ultra',
    'Galaxy Phone': 'Wayar Galaxy',
    'Browse all seven prize categories': 'Duba nau’o’in kyaututtuka bakwai',
    '7 prize categories': 'Nau’o’in kyaututtuka 7',
    'up for grabs every cycle': 'a kowane zagayen mako',
    'Resets every Monday 00:00': 'Yana sabuntawa kowace Litinin ƙarfe 12:00 dare',

    // Stats Band
    'States and the FCT competing weekly': 'Jihohi da Abuja da za su fafata kowane mako',
    'Days per leaderboard reward cycle': 'Kwanaki a kowane zagayen gasar mako',
    'Seconds to register and start playing': 'Dakika don yin rajista da fara wasa',
    'Referral tiers rewarding your network': 'Matakan gayyata biyu masu ba da maki',

    // How it works
    'How HopeDrop Works': 'Yadda HopeDrop Yake Aiki',
    'Four simple steps from sign-up to weekly rewards': 'Matakai huɗu masu sauƙi daga rajista zuwa cin kyauta',
    'Designed for everyday Nigerians on any phone — no long articles, just fast daily Drops that inform and reward.': 'An tsara shi don kowane ɗan Najeriya a kowace waya — babu dogon rubutu, tambayoyi ne masu sauri da ilimantarwa.',
    'Register your profile': 'Yi rajistar asusunka',
    'Sign up in under a minute with your name, phone number, State, LGA and Ward.': 'Yi rajista cikin ƙasa da minti ɗaya da sunanka, lambar waya, Jiha, Ƙaramar Hukuma da Mazaba.',
    'Play daily Drops': 'Buga gasar yau da kullum',
    'Answer timed questions on administration projects and policies, keep your streak alive and learn from every round.': 'Amsa tambayoyi masu ƙayyadadden lokaci kan ayyukan gwamnati, kiyaye jerin nasararka kuma ƙara sani.',
    'Share your scorecard': 'Raba katin makinka',
    'Post your Digital Scorecard and Participant Badge to WhatsApp, Facebook and X to earn bonus points and grow your invites.': 'Wallafa Katin Makinka da Katin Shiganka a WhatsApp, Facebook da X don samun ƙarin maki.',
    'Win weekly rewards': 'Ci kyaututtukan mako',
    'Climb the weekly leaderboard for cash prizes, motorcycles, smartphones, laptops, tablets and public recognition.': 'Hau jerin gwarazan mako don cin kuɗi, babura, wayoyi, kwamfutoci da yabo.',

    // About / Initiative
    'About the Initiative': 'Game da Shirin',
    'Learn the Renewed Hope record, one Drop at a time': 'Koyi ayyukan Renewed Hope a kowane zagaye',
    "HopeDrop puts the Tinubu–Shettima administration's infrastructure, economic reforms, education programmes and social initiatives directly in front of citizens in an engaging, verifiable format.": 'HopeDrop yana gabatar da ayyukan more rayuwa, gyare-gyaren tattalin arziki, shirye-shiryen ilimi da tallafin al’umma na gwamnatin Tinubu–Shettima cikin sauƙi da gaskiya.',
    'Verified awareness:': 'Sahihin ilimi:',
    'Every question ends with a concise explanation so players leave each round with real facts.': 'Kowace tambaya tana ƙarewa da taƙaitaccen bayani don ɗan wasa ya ƙaru da sahihan bayanai.',
    'Daily streaks & retention:': 'Yin wasa kullum:',
    'Fresh Drops drop every day alongside weekly leaderboard resets.': 'Sabbin tambayoyi suna fitowa kowace rana tare da sabunta jerin gwaraza kowane mako.',
    'Nationwide grassroots reach:': 'Isar da sako har tushe:',
    'Organised across all 36 States, FCT, LGAs and Wards, light on mobile data.': 'An tsara shi ta Jihohi, Ƙananan Hukumomi da Mazabu, kuma baya cin data da yawa.',

    // Scorecard & Referrals
    'Reach & Recognition': 'Isarwa da Yabo',
    'Your scorecard and badge, ready to share': 'Katin makinka da katin shiga, a shirye don rabawa',
    'After every round, HopeDrop generates a Digital Scorecard with your points, weekly rank and personal invite link — plus a customisable Participant Badge with a scannable QR code.': 'Bayan kowane zagaye, HopeDrop yana samar da Katin Maki na Dijital mai makinka, matsayinka na mako da hanyar gayyatarka — tare da Katin Shiga mai lambar QR.',
    'Bonus points when you share to WhatsApp, Facebook and X': 'Ƙarin maki idan ka raba a WhatsApp, Facebook da X',
    'Personal referral link and QR code built right into your card': 'Hanyar gayyatarka da lambar QR suna jikin katinka kai tsaye',
    'Live weekly rank updates as you play and invite others': 'Sabunta matsayinka na mako kai tsaye yayin da kake wasa da gayyatar abokai',
    'Find Your Participant Badge': 'Nemo Katin Shiganka',
    'Your Name, Your State': 'Sunanka, Jiharka',
    'Personal invite link & QR code included': 'Tare da hanyar gayyatarka da lambar QR',
    'Create Account to Get Yours': 'Buɗe Asusu don Samun Naka',
    'Two-Tier Growth Engine': 'Tsarin Gayyata Mai Mataki Biyu',
    'Invite friends. Earn twice.': 'Gayyaci abokai. Samu maki sau biyu.',
    'Every share spreads verified awareness to your contacts and rewards you for both direct invites and the people they bring in.': 'Kowane rabawa yana yaɗa sahihan bayanai ga abokanka kuma yana ba ka maki a kan waɗanda ka gayyata da waɗanda su ma suka gayyata.',
    'You': 'Kai',
    'Your link': 'Hanyarka',
    'Every scorecard and badge carries your personal invite link and QR code.': 'Kowane katin maki da katin shiga yana ɗauke da hanyar gayyatarka da lambar QR.',
    'Direct invites': 'Gayyata kai tsaye',
    '+50 pts': 'Maki +50',
    'Earned when a friend registers with your link and completes their first Drop.': 'Ana samu idan aboki ya yi rajista da hanyarka kuma ya kammala zagayensa na farko.',
    'Second-tier invites': 'Gayyata mataki na biyu',
    '+20 pts': 'Maki +20',
    'Bonus points every time your direct invitees bring someone new onto the board.': 'Ƙarin maki duk lokacin da waɗanda ka gayyata suka kawo wani sabon ɗan wasa.',

    // Weekly Leaderboard (Home + Top 100)
    'Weekly Competition': 'Gasar Mako',
    "This week's top players": 'Gwarazan wannan makon',
    "This week's leaderboard": 'Jerin gwarazan wannan makon',
    'View Top 100 →': 'Duba Gwaraza 100 →',
    'Weekly': 'Mako',
    'Overall': 'Jimilla',
    'Loading live weekly leaderboard...': 'Ana ɗora jerin gwarazan wannan makon...',
    'View Full Top 100 Leaderboard →': 'Duba Cikakken Jerin Gwaraza 100 →',
    'Rewards reset in': 'Lokacin sabunta gasar',
    'Weekly Rewards Reset In': 'Lokacin Sabunta Gasar Mako',
    'Days': 'Kwanaki',
    'Hours': 'Awanni',
    'Mins': 'Mintuna',
    'Secs': 'Dakika',
    'Top performers each week win cash, devices, motorcycles and national recognition. Everyone starts fresh every Monday at 00:00.': 'Gwarazan kowane mako suna lashe kuɗi, na’urori, babura da yabo. Kowa yana farawa sabo kowace Litinin ƙarfe 12:00 dare.',
    "Join this week's board": 'Shiga gasar wannan makon',
    'National Top 100 Leaderboard': 'Jerin Gwaraza 100 na Ƙasa',
    'Active Week Cycle': 'Zagayen Wannan Makon',
    'Auto-refreshes hourly': 'Yana sabuntawa duk awa ɗaya',
    'This Week': 'Wannan Makon',
    'Overall Points': 'Jimillar Maki',
    'Top 100 Standings': 'Matsayin Gwaraza 100',
    "Play Today's Drop →": 'Buga Gasar Yau →',
    'Rank': 'Matsayi',
    'Username': 'Sunan Mai Amfani',
    'Player Rank': 'Darajar Ɗan Wasa',
    'Drops': 'Zagaye',
    'Weekly Pts': 'Makin Mako',
    'Overall Pts': 'Jimillar Maki',
    'All States (Nationwide)': 'Duk Jihohi (Ƙasa Baki Ɗaya)',

    // Support Band on Homepage & Support Page
    'Help keep HopeDrop free, fair and growing.': 'Taimaka wajen ci gaba da kiyaye HopeDrop kyauta kuma mai inganci.',
    'HopeDrop runs on the energy of citizens, partners and community volunteers — currently live in Katsina State and expanding across Nigeria. Explore how individuals and organisations can back the challenge.': 'HopeDrop yana gudana ne da goyon bayan al’umma, abokan hulɗa da masu sa kai — a halin yanzu yana aiki a Jihar Katsina kuma yana faɗaɗa zuwa sauran jihohi. Dubi hanyoyin da za ka iya tallafawa shirin.',
    'Back cash, phones, bikes & tech prizes': 'Ɗauki nauyin kuɗi, wayoyi, babura da na’urori',
    'Verified Drops': 'Sahihan Tambayoyi',
    'Support fact-checked daily trivia rounds': 'Tallafawa bincike da tabbatar da gaskiyar tambayoyi',
    'Community Reach': 'Isar da Sako',
    'Help expand to more wards & states': 'Taimaka wajen faɗaɗawa zuwa ƙarin mazabu da jihohi',
    'Learn about giving, prize sponsorships, ambassador opportunities, and how to spread the word.': 'Koyi game da tallafi, ɗaukar nauyin kyauta, zama jakada, da yaɗa labari.',
    'HopeDrop runs on the energy of citizens, partners and volunteers. Choose the way you want to help keep the challenge free, fair and growing.': 'HopeDrop yana gudana ne da ƙoƙarin al’umma, abokan hulɗa da masu sa kai. Zaɓi hanyar da kake so ka tallafawa shirin.',
    'Give': 'Tallafin Kuɗi',
    'On Hold': 'An Dakatar Ɗan Lokaci',
    'Contribute to weekly rewards and running costs': 'Bayar da gudummawa don kyaututtukan mako',
    'Sponsor a prize': 'Ɗaukar nauyin kyauta',
    'Put your brand behind a weekly reward': 'Sanya sunan kamfaninka a kyautar mako',
    'Become an ambassador': 'Zama jakada',
    'Bring your community onto HopeDrop': 'Kawo al’ummarka cikin HopeDrop',
    'Spread the word': 'Yaɗa labari',
    'Invite friends and share your scorecard': 'Gayyaci abokai kuma raba katin makinka',
    'Give to the initiative': 'Bayar da tallafin kuɗi',
    'Direct financial contributions are temporarily paused while we finalize our verified payment and receipt channels.': 'An ɗan dakatar da karɓar tallafin kuɗi kai tsaye yayin da muke kammala tsarin biyan kuɗi mai inganci.',
    'Currently On Hold': 'An Dakatar Ɗan Lokaci',
    'Online giving & bank transfers will open soon.': 'Tallafin kuɗi ta yanar gizo zai buɗe nan ba da daɗewa ba.',
    'Sponsor a Prize →': 'Ɗauki Nauyin Kyauta →',
    'Become an Ambassador': 'Zama Jakada',
    'Sponsor a weekly prize': 'Ɗauki nauyin kyautar mako',
    'Back one of our active prize categories — or propose a custom reward — and let your organisation stand behind the players who win.': 'Zaɓi ɗaya daga cikin nau’o’in kyaututtukanmu ko ka shigar da kyautar da kake so ka ɗauki nauyinta.',
    'Organisation': 'Ƙungiya / Kamfani',
    'Contact person': 'Sunan Mai Magana',
    'Email address': 'Adireshin Imel',
    'Prize category you would like to sponsor': 'Nau’in kyautar da kake son ɗaukar nauyi',
    'Specify the prize you want to sponsor': 'Bayyana kyautar da kake son ɗaukar nauyi',
    'Submit Sponsorship Inquiry': 'Aika Buƙatar Ɗaukar Nauyi',
    'Spread the Word': 'Yaɗa Labari',
    'Back one of our active prize categories — or propose a custom reward — and support the players who win.': 'Zaɓi ɗaya daga cikin nau’o’in kyaututtukanmu ko ka shigar da kyautar da kake son ɗaukar nauyinta don tallafa wa gwaraza.',
    'Become a HopeDrop ambassador': 'Zama Jakadan HopeDrop',
    'Help people in your ward, campus or community join the challenge and learn the facts.': 'Taimaka wa mutane a mazabarka, makaranta ko unguwa su shiga gasar.',
    'Full name': 'Cikakken Suna',
    'Full Name': 'Cikakken Suna',
    'Phone number': 'Lambar Waya',
    'Phone Number': 'Lambar Waya',
    'Email Address': 'Adireshin Imel',
    'Apply to be an ambassador': 'Aika buƙatar zama jakada',
    'The simplest way to help is to invite people. The more players, the bigger and better the challenge becomes.': 'Hanya mafi sauƙi ta tallafawa ita ce gayyatar abokai. Yawan ’yan wasa yana ƙara armashin gasar.',
    'Join and get my invite link': 'Yi rajista don samun hanyar gayyatarka',
    'Weekly rewards': 'Kyaututtukan mako',
    'Free for every player': 'Kyauta ga kowa',

    // Register & Sign In (Homepage + Referral)
    'Get Started': 'Fara Yanzu',
    'Join the challenge or sign in': 'Shiga gasar ko buɗe asusunka',
    'Register once with your phone number and location so your points count on your State, LGA and national boards. Already registered? Switch to Sign in.': 'Yi rajista sau ɗaya da lambar wayarka da yankinka domin makinka su shiga jerin Jiharka, Ƙaramar Hukuma da ƙasa. Kana da asusu tuni? Zaɓi Shiga.',
    'Free to join on any mobile browser': 'Kyauta ne a kowace wayar hannu',
    'Instant access to daily Drops & Participant Badge': 'Samun damar tambayoyin kullum da Katin Shiga nan take',
    'Location-tagged representation across all 36 States & FCT': 'Wakilcin yanki a faɗin Jihohi da Abuja',
    'NIN (11 digits, optional)': 'Lambar NIN (lambobi 11, ba dole ba)',
    "Your details are used solely to manage your HopeDrop account, verify weekly reward winners and measure regional participation in line with Nigeria's Data Protection Act (NDPA).": 'Ana amfani da bayananka ne kawai don gudanar da asusunka na HopeDrop, tantance masu cin kyaututtukan mako da bin dokar kare bayanan Najeriya (NDPA).',
    'Prefer logging in with a one-time email code?': 'Kana son shiga da lambar sirri ta imel?',
    '6-Digit Verification Code (Email or Authenticator App)': 'Lambar Tabbatarwa Mai Lambobi 6 (Imel ko Manhajar 2FA)',
    'Learn about prize sponsorships, upcoming giving options, and how to spread the word.': 'Koyi game da ɗaukar nauyin kyauta, shirye-shiryen tallafi masu zuwa, da yadda za ka yaɗa labari.',
    'Join HopeDrop': 'Yi Rajista',

    // Footer
    '© 2026 HopeDrop — Renewed Hope Digital Enlightenment Challenge.': '© 2026 HopeDrop — Gasar Wayar da Kai ta Dijital ta Renewed Hope.',
    'All rights reserved.': 'An tanadi dukkan haƙƙoƙi.',
    'The Renewed Hope Digital Enlightenment Challenge — connecting everyday Nigerians with the projects, policies and achievements of the Tinubu–Shettima administration through daily trivia and weekly rewards.': 'Gasar Wayar da Kai ta Dijital ta Renewed Hope — tana haɗa ’yan Najeriya da ayyuka, manufofi da nasarorin gwamnatin Tinubu–Shettima ta hanyar tambayoyin kullum da kyaututtukan mako.',
    'Explore': 'Bincika',
    'Digital Scorecard': 'Katin Maki na Dijital',
    'Weekly Leaderboard': 'Jerin Gwarazan Mako',
    'Participation': 'Shiga Gasa',
    'Two-Tier Referrals': 'Tsarin Gayyata Biyu',
    'Register Now': 'Yi Rajista Yanzu',
    'Player Portal Sign In': 'Shafin Shigar Ɗan Wasa',
    'Data Privacy (NDPA)': 'Kare Bayanai (NDPA)',
    'Create my account': 'Buɗe asusuna',
    'Sign in to HopeDrop': 'Shiga HopeDrop',
    'Password': 'Kalmar Sirri',
    'Confirm password': 'Tabbatar da kalmar sirri',
    'Confirm Password': 'Tabbatar da Kalmar Sirri',
    'Email, Phone, or Username': 'Imel, Lambar Waya, ko Sunan Mai Amfani',
    'Open Player Sign-In Portal →': 'Buɗe Shafin Shiga →',
    'Create Your HopeDrop Account': 'Buɗe Asusunka na HopeDrop',
    'Complete your registration below to join the challenge and activate your account.': 'Cika bayanan da ke ƙasa don shiga gasar da buɗe asusunka.',
    'Referral Code': 'Lambar Gayyata',
    'Free Entry': 'Shiga Kyauta',
    'Create Account & Join HopeDrop': 'Buɗe Asusu & Shiga HopeDrop',
    'Already have a HopeDrop account?': 'Kana da asusun HopeDrop tuni?',
    'Sign in to Player Portal →': 'Shiga Shafin Ɗan Wasa →',
    'Invited By': 'Wanda Ya Gayyace Ka',

    // Badge Lookup Page
    'Official Participant Badge': 'Katin Shiga na Ɗan Wasa',
    'Fetch Your HopeDrop Badge': 'Nemo Katin Shiganka na HopeDrop',
    'Enter your registered HopeDrop username below to load your live Participant Badge, rank, stats, and scannable QR invite link.': 'Shigar da sunan mai amfani (username) da ka yi rajista da shi don ganin Katin Shiganka, matsayinka da lambar QR.',
    'Share my badge': 'Raba katina',
    'Create Your HopeDrop Account →': 'Buɗe Asusunka na HopeDrop →',
    'Weekly rank': 'Matsayin mako',
    'Points': 'Maki',
    'Drops answered': 'Tambayoyin da aka amsa',
    'Scan to join the challenge': 'Duba QR don shiga gasar',
    'Answer Drops. Climb the weekly board.': 'Amsa tambayoyi. Hau jerin gwaraza.'
  };

  // Placeholder translations
  const HA_PH = {
    'Search @username or State...': 'Nemo @sunan_mai_amfani ko Jiha...',
    'Enter your username': 'Shigar da sunanka na amfani',
    'Enter the prize you would like to sponsor': 'Shigar da kyautar da kake son ɗaukar nauyi',
    'Company or group': 'Sunan kamfani ko ƙungiya',
    'Your name': 'Sunanka',
    'Your full name': 'Cikakken sunanka',
    'Create strong password': 'Ƙirƙiri kalmar sirri mai ƙarfi',
    'Re-enter password': 'Sake shigar da kalmar sirri',
    'Enter your password': 'Shigar da kalmar sirrinka',
    'Tell us a little about your plans': 'Faɗa mana kaɗan game da shirinka',
    'Tell us about your ward or community reach...': 'Faɗa mana game da mazabarka ko al’ummarka...',
    'Enter your 11-digit National Identification Number': 'Shigar da lambar NIN mai lambobi 11'
  };

  let currentLang = (localStorage.getItem(STORAGE_KEY) === 'ha') ? 'ha' : 'en';

  function translateTree(root, lang) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (/^(SCRIPT|STYLE|NOSCRIPT|CODE|PRE|TEXTAREA)$/i.test(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (p.closest('.hd-lang-switch')) return NodeFilter.FILTER_REJECT;
        return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);

    for (const tn of nodes) {
      if (tn._hdEn === undefined) {
        const raw = tn.nodeValue;
        const key = norm(raw);
        if (HA[key]) {
          tn._hdEn = raw;
          tn._hdKey = key;
        }
      }
      if (tn._hdEn !== undefined) {
        if (lang === 'ha') {
          const lead = (tn._hdEn.match(/^\s*/) || [''])[0];
          const trail = (tn._hdEn.match(/\s*$/) || [''])[0];
          tn.nodeValue = lead + HA[tn._hdKey] + trail;
        } else {
          tn.nodeValue = tn._hdEn;
        }
      }
    }

    root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(el => {
      if (el._hdEnPh === undefined) {
        const ph = norm(el.getAttribute('placeholder'));
        if (HA_PH[ph]) {
          el._hdEnPh = el.getAttribute('placeholder');
          el._hdPhKey = ph;
        }
      }
      if (el._hdEnPh !== undefined) {
        el.setAttribute('placeholder', lang === 'ha' ? HA_PH[el._hdPhKey] : el._hdEnPh);
      }
    });
  }

  function applyLang(lang) {
    currentLang = lang === 'ha' ? 'ha' : 'en';
    localStorage.setItem(STORAGE_KEY, currentLang);
    document.documentElement.lang = currentLang;
    translateTree(document.body, currentLang);
    document.querySelectorAll('.hd-lang-switch button').forEach(b => {
      const active = b.dataset.lang === currentLang;
      b.classList.toggle('on', active);
      b.setAttribute('aria-pressed', String(active));
    });
  }

  function makeSwitcher() {
    const wrap = document.createElement('div');
    wrap.className = 'hd-lang-switch';
    wrap.setAttribute('role', 'group');
    wrap.setAttribute('aria-label', 'Language switcher');
    wrap.innerHTML = '<button type="button" data-lang="en">EN</button><button type="button" data-lang="ha">HA</button>';
    wrap.querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => applyLang(btn.dataset.lang));
    });
    return wrap;
  }

  function injectStyles() {
    if (document.getElementById('hdI18nStyles')) return;
    const st = document.createElement('style');
    st.id = 'hdI18nStyles';
    st.textContent = `
      .hd-lang-switch{
        display:inline-flex;align-items:center;border:2px solid #052E17;background:#fff;flex:none;
      }
      .hd-lang-switch button{
        border:0;background:transparent;color:#052E17;padding:6px 10px;
        font:800 .74rem 'Figtree',Arial,sans-serif;letter-spacing:.06em;cursor:pointer;line-height:1;
        transition:background .15s,color .15s;
      }
      .hd-lang-switch button.on{background:#052E17;color:#72BF08}
      .hd-lang-switch button:hover:not(.on){background:#F2F7F3}
      .hd-lang-float{margin-left:auto;margin-right:8px}
      @media(max-width:640px){
        .hd-lang-switch button{padding:5px 8px;font-size:.7rem}
      }
    `;
    document.head.appendChild(st);
  }

  function mountSwitchers() {
    injectStyles();
    // 1. Homepage / Leaderboard / Support / Badge headers
    const headerTargets = [
      document.querySelector('header .nav-actions'),
      document.querySelector('header .nav-acts'),
      document.querySelector('header .in'),
      document.querySelector('.brand-top')
    ].filter(Boolean);

    if (headerTargets.length > 0) {
      const target = headerTargets[0];
      const sw = makeSwitcher();
      if (target.classList.contains('in') || target.classList.contains('brand-top')) {
        sw.classList.add('hd-lang-float');
        target.insertBefore(sw, target.lastElementChild);
      } else {
        target.insertBefore(sw, target.firstChild);
      }
    }

    // 2. Also mount a switcher inside mobile drawer if present (and beside menu button on mobile)
    const menuBtn = document.getElementById('menuBtn');
    if (menuBtn && menuBtn.parentElement) {
      const mobSw = makeSwitcher();
      mobSw.classList.add('hd-lang-mob');
      const mStyle = document.createElement('style');
      mStyle.textContent = '.hd-lang-mob{display:none}@media(max-width:980px){.hd-lang-mob{display:inline-flex;margin-left:auto}}';
      document.head.appendChild(mStyle);
      menuBtn.parentElement.insertBefore(mobSw, menuBtn);
    }
  }

  function init() {
    mountSwitchers();
    applyLang(currentLang);

    // Re-translate dynamic prize/text updates if Hausa is active
    let raf = 0;
    const obs = new MutationObserver(() => {
      if (currentLang !== 'ha') return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => translateTree(document.body, 'ha'));
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
