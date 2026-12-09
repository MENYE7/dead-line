// The case file: "Death at the Meridian".
// Each game picks a culprit at random. Every suspect's secret and every witness
// fact is written so the three possible worlds stay internally consistent.

export const PUBLIC_FACTS = `Victor Hale, sixty-two, owner of the Meridian Hotel, was found dead in the hotel's wine cellar at 11:40 pm by a waiter. He was poisoned: a half-finished glass of 1961 Bordeaux sat beside him. The coroner puts the time of death between 11:10 and 11:30 pm. The cellar has one door, at the bottom of the service stairs behind the front desk. The cellar key normally hangs on a hook behind the front desk. Hale was widely disliked. Three people with reasons to hate him were in the building and are being held in the lobby: Marco Bellini, the head chef; Lady Evelyn Ashford, a long-staying guest; and Sam Reyes, the night porter.`;

export const SUSPECT_IDS = ['chef', 'countess', 'porter'];

export const CHARACTERS = {
  inspector: {
    id: 'inspector',
    name: 'Inspector Frank Doyle',
    short: 'the inspector',
    voice: 'en-US-Chirp3-HD-Charon',
    firstGreeting:
      "Doyle, homicide. Glad you called, Detective. Victor Hale, owner of the Meridian Hotel, is dead in his own wine cellar. Poisoned. I've got three suspects in the lobby and ten minutes before their lawyers spring them. Who do you want first: the chef, Lady Ashford, or the night porter?",
    returnGreeting: "Doyle here. What have you got, Detective?",
  },
  chef: {
    id: 'chef',
    name: 'Marco Bellini',
    short: 'the chef',
    voice: 'en-US-Chirp3-HD-Fenrir',
    greeting: "Bellini. Yes, yes, I know why you call. Ask your questions, my friend, I have a kitchen to close.",
    personality:
      'Head chef, mid-fifties, Italian, theatrical and hot-tempered. Proud of his food, wounded easily, swings between charm and outrage. Calls the detective "my friend" and drops the odd Italian word (mamma mia, basta, allora).',
    publicStory: 'You were in your kitchen all night, from five o\'clock until the body was found. "Ask anyone."',
    innocentSecret:
      'Hale told you at 10:50 pm that you were fired as of Friday, and you hated him for it. From about 11:20 to 11:35 you were out back by the bins, smoking and drinking a bottle of the hotel\'s champagne you had swiped. You are ashamed of it and afraid it makes you look guilty, so you lie and say you never left the kitchen.',
    guiltySecret:
      'You killed Hale. At 10:50 pm he told you that you were fired as of Friday. At about 11:10 you took a tin of rat poison from the kitchen dry store, went down the service stairs to the cellar where Hale was tasting wine, argued with him, and stirred poison into his glass while he turned to the rack. You were back in the kitchen by 11:25. The open tin is still in the dry store. You claim you never left the kitchen.',
  },
  countess: {
    id: 'countess',
    name: 'Lady Evelyn Ashford',
    short: 'Lady Ashford',
    voice: 'en-US-Chirp3-HD-Kore',
    greeting: "This is Evelyn Ashford. I do hope this won't take long, Detective.",
    personality:
      'An aristocrat in her sixties. Icy, precise, condescending, never raises her voice. Uses long, elegant sentences when comfortable and becomes clipped and short when cornered. Calls the caller "Detective".',
    publicStory: 'You retired to your suite at ten with a book and a sleeping draught and did not leave until the police knocked.',
    innocentSecret:
      'Hale was blackmailing you with old love letters, and you have been paying him every month. Around 11:15 you slipped down to Hale\'s ground-floor office to search for the letters, found nothing, and were back in your suite by 11:30. You lie about leaving your suite because the blackmail would ruin you and make you look guilty.',
    guiltySecret:
      'You killed Hale. He was blackmailing you with old love letters. You arranged to meet him in the cellar at 11:15 to make a payment. You brought your heart medication, digitalis, crushed in a handkerchief, and tipped it into his wine while he counted the money. You took the letters, which are now in your handbag, and left at about 11:25. You claim you never left your suite.',
  },
  porter: {
    id: 'porter',
    name: 'Sam Reyes',
    short: 'the night porter',
    voice: 'en-US-Chirp3-HD-Puck',
    greeting: "Uh, hi, this is Sam. Sam Reyes, the night porter. Am I, like, in trouble?",
    personality:
      'Night porter, twenty-four. Nervous, eager to please, rambles when anxious, says "uh" and "like" a lot, over-explains. Calls the caller "Detective".',
    publicStory: 'You were at the front desk all night, never left it, and saw nothing strange.',
    innocentSecret:
      'You owe Hale eight thousand dollars and he was demanding it back. From about 11:05 to 11:30 you left the front desk to play online poker on your phone in the staff room, trying to win the money back. You lost. You lie about it because leaving the desk could get you fired and the debt gives you a motive. The staff room window looks out onto the service stairs.',
    guiltySecret:
      'You killed Hale. You owed him eight thousand dollars and he threatened to go to the police about cash missing from the till. At about 11:10 you took the cellar key from its hook and a tin of rat poison from the porter\'s pest-control cupboard, went down to the cellar, and poured poison into his glass while he fetched a bottle. You were back by 11:30 and hung the key back up. You claim you never left the front desk.',
  },
};

// What each innocent suspect witnessed, depending on who the culprit is.
export const WITNESS = {
  chef: {
    countess:
      'At about 11:05 pm Lady Ashford came into your kitchen, which she never does. She was pale and asked you which way to the wine cellar. You pointed her to the service stairs.',
    porter:
      'At about 11:15 pm a furious guest stormed into your kitchen complaining that the front desk bell had been ringing for ten minutes and nobody came. The porter was nowhere to be found.',
  },
  countess: {
    chef:
      'At about 11:15 pm, walking past the service stairs toward Hale\'s office, you heard Hale\'s voice down in the cellar arguing with a man with a strong Italian accent.',
    porter:
      'At about 11:15 pm, passing the front desk on your way to Hale\'s office, you noticed the desk was empty and the cellar key was missing from its hook.',
  },
  porter: {
    chef: 'From the staff room window, at about 11:10 pm, you saw someone in a white chef\'s jacket go down the service stairs toward the cellar.',
    countess:
      'From the staff room window, at about 11:25 pm, you saw Lady Ashford hurrying up from the service stairs, clutching her handbag, looking shaken.',
  },
};

// Places the inspector can send an officer to search.
export const SEARCHES = {
  kitchen_store: {
    label: 'the kitchen dry store',
    result: {
      chef: 'An open tin of rat poison, a few spoonfuls missing, the spoon still in it.',
      default: 'Ordinary dry store. A tin of rat poison on the top shelf, still sealed, dust on the lid.',
    },
  },
  ashford_handbag: {
    label: "Lady Ashford's handbag",
    result: {
      countess: 'A bundle of old love letters tied with a ribbon, and a bottle of digitalis heart pills, half empty.',
      default: 'A paperback, reading glasses, and a bottle of digitalis heart pills, nearly full.',
    },
  },
  porter_cupboard: {
    label: "the porter's pest-control cupboard",
    result: {
      porter: 'A tin of rat poison with the seal freshly broken, and a crumpled IOU to Victor Hale for eight thousand dollars.',
      default: 'Mops, light bulbs, a sealed tin of rat poison. And a crumpled IOU to Victor Hale for eight thousand dollars.',
    },
  },
  hale_office: {
    label: "Hale's office",
    result: {
      countess:
        'Neat and untouched. In the safe, a ledger of monthly payments from "E. Ashford", with tonight\'s date pencilled in next to the words "cellar, eleven fifteen".',
      default:
        'Drawers yanked open, papers everywhere: someone searched it in a hurry tonight. In the safe, a ledger of monthly payments from "E. Ashford".',
    },
  },
  cellar: {
    label: 'the wine cellar',
    result: {
      chef: 'A smear of flour on the stair rail, and the faint smell of garlic near the body.',
      countess: 'A faint trace of lavender perfume, and a pearl button from a lady\'s glove under the rack.',
      porter: 'A brass luggage tag with the hotel crest, the kind porters carry, on the floor by the rack.',
    },
  },
};

export const SOLUTIONS = {
  chef: 'Marco Bellini did it. Hale fired him at 10:50. At 11:10 he took rat poison from the kitchen dry store, went down to the cellar, and stirred it into Hale\'s Bordeaux. Lady Ashford heard Hale arguing with an Italian voice, and the porter saw a white chef\'s jacket on the service stairs.',
  countess:
    'Lady Evelyn Ashford did it. Hale was blackmailing her over old love letters. She met him in the cellar at 11:15 to pay, and slipped her crushed digitalis heart pills into his wine. The chef saw her asking the way to the cellar, the porter saw her hurrying up the stairs with her handbag, and the letters were in it.',
  porter:
    'Sam Reyes, the night porter, did it. He owed Hale eight thousand dollars and Hale threatened him with the police. At 11:10 he took the cellar key and rat poison from his cupboard and poisoned Hale\'s glass. The front desk sat empty and the cellar key was missing from its hook.',
};

export function searchResult(location, culprit) {
  const s = SEARCHES[location];
  if (!s) return null;
  return s.result[culprit] ?? s.result.default ?? 'Nothing of interest.';
}

// ---------------------------------------------------------------------------
// Languages. The case file above stays in English (Claude reads it fine);
// only what the caller hears changes.
export const LANGS = {
  en: {
    code: 'en-US',
    voices: { inspector: 'en-US-Chirp3-HD-Charon', chef: 'en-US-Chirp3-HD-Fenrir', countess: 'en-US-Chirp3-HD-Kore', porter: 'en-US-Chirp3-HD-Puck' },
    firstGreeting: CHARACTERS.inspector.firstGreeting,
    returningPrefix: 'Detective, you again. Good. ',
    returnGreeting: CHARACTERS.inspector.returnGreeting,
    finalGreeting: "Doyle. That's time, Detective. The lawyers are at the door and I can hold them one more minute. Who killed Victor Hale?",
    timeUp: "Sorry, Detective, my lawyer just walked in. I've got nothing more to say. Let me put you back to Doyle.",
    handBack: { chef: 'Bene, bene. Go, talk to your inspector.', countess: 'Gladly. Do give Doyle my regards.', porter: "Oh, uh, okay. Putting you back to Doyle. Thanks." },
    greetings: { chef: CHARACTERS.chef.greeting, countess: CHARACTERS.countess.greeting, porter: CHARACTERS.porter.greeting },
    hints: 'Bellini, Marco Bellini, Lady Ashford, Ashford, Evelyn, Sam Reyes, Sam, Hale, Victor Hale, Meridian, Doyle, Inspector Doyle, night porter, porter, chef, the chef, cellar, wine cellar, Bordeaux, digitalis, search, handbag, cupboard, office, dry store, accuse, killer',
    crackle: 'Sorry, the line crackled. Could you say that again?',
    closed: 'Sorry, this line is closed. Please call back.',
    dead: 'Sorry Detective, the line went dead. Call back and we will pick it up.',
    instruction: '',
  },
  fr: {
    code: 'fr-FR',
    voices: { inspector: 'fr-FR-Chirp3-HD-Charon', chef: 'fr-FR-Chirp3-HD-Fenrir', countess: 'fr-FR-Chirp3-HD-Kore', porter: 'fr-FR-Chirp3-HD-Puck' },
    firstGreeting:
      "Doyle, brigade criminelle. Merci d'avoir appelé, détective. Victor Hale, le propriétaire de l'hôtel Meridian, est mort dans sa propre cave à vin. Empoisonné. J'ai trois suspects dans le hall et dix minutes avant que leurs avocats les fassent sortir. Par qui voulez-vous commencer : le chef, Lady Ashford, ou le portier de nuit ?",
    returningPrefix: 'Détective, encore vous. Tant mieux. ',
    returnGreeting: "Doyle à l'appareil. Qu'est-ce que vous avez, détective ?",
    finalGreeting: "Doyle. C'est l'heure, détective. Les avocats sont à la porte, je peux les retenir encore une minute. Qui a tué Victor Hale ?",
    timeUp: "Désolé, détective, mon avocat vient d'arriver. Je n'ai plus rien à dire. Je vous repasse l'inspecteur Doyle.",
    handBack: { chef: "Bene, bene. Allez, je vous repasse votre inspecteur.", countess: "Avec plaisir. Mes amitiés à l'inspecteur Doyle.", porter: "Ah, euh, d'accord. Je vous repasse l'inspecteur. Merci." },
    greetings: {
      chef: "Bellini. Oui, oui, je sais pourquoi vous appelez. Posez vos questions, mon ami, j'ai une cuisine à fermer.",
      countess: "Ici Evelyn Ashford. J'espère que ce ne sera pas long, détective.",
      porter: "Euh, allô, c'est Sam. Sam Reyes, le portier de nuit. Je suis, genre, dans les ennuis ?",
    },
    hints: 'Bellini, Marco Bellini, Lady Ashford, Evelyn, Sam Reyes, Sam, Hale, Victor Hale, Meridian, Doyle, inspecteur Doyle, portier de nuit, portier, chef, cave, Bordeaux, digitaline, inspecteur, fouille, réserve, placard, bureau',
    crackle: 'Pardon, la ligne a grésillé. Vous pouvez répéter ?',
    closed: 'Désolé, cette ligne est fermée. Rappelez plus tard.',
    dead: 'Désolé détective, la ligne a coupé. Rappelez et on reprendra.',
    instruction:
      'LANGUAGE: The detective is playing in French. Speak only natural spoken French from France, whatever language the case file is written in. Address the detective as "vous" and "détective". Keep names as they are (Bellini, Lady Ashford, Sam Reyes, Victor Hale, hôtel Meridian). Say times the French way ("onze heures et quart"). The wine cellar is "la cave" (never "grotte"); a search is "une fouille"; the dry store is "la réserve de la cuisine"; the lobby is "le hall" (never "la lobby"). The detective\'s gender is unknown: avoid gendered agreements such as "prêt/prête", "sûr/sûre", "trompé/trompée" and rephrase instead ("C\'est votre dernier mot ?", "C\'est certain ?"). If it truly cannot be avoided, use the masculine.',
  },
};

export const langOf = (game) => LANGS[game?.lang] || LANGS.en;
