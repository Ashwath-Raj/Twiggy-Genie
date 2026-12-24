import Sanscript from '@indic-transliteration/sanscript'
// These are retrieval descriptions of dish families, never evidence about a particular recipe.
const families: Record<string, string> = {
  'Aloo Paratha': 'potato stuffed whole wheat flatbread Punjabi breakfast tawa',
  'Bhel Puri': 'crunchy puffed rice chaat snack Mumbai street food',
  'Butter Chicken': 'murgh makhani creamy tomato chicken curry Punjabi',
  'Chettinad Chicken': 'peppery aromatic Tamil chicken curry south Indian',
  'Chilli Paneer': 'Indo Chinese stir fried cottage cheese peppers',
  'Chicken Kathi Roll': 'wrapped flatbread stuffed chicken handheld roll',
  'Chocolate Brownie': 'baked chocolate square dense fudgy dessert cake',
  'Chole Bhature': 'chickpea curry fluffy deep fried bread Punjabi',
  'Crab Masala': 'spiced crab seafood curry',
  Dabeli: 'Gujarati spiced potato bun street sandwich',
  'Dal Makhani': 'creamy black lentils slow cooked Punjabi dal',
  'Egg Biryani': 'layered spiced basmati rice with egg',
  'Egg Fried Rice': 'wok tossed Chinese rice and egg',
  'Fish Fry': 'crispy pan fried fish seafood',
  'Fruit Custard': 'chilled fruit pudding creamy dessert',
  'Grilled Chicken Bowl': 'grilled chicken protein bowl',
  'Gulab Jamun': 'soft round sweet dumplings in rose sugar syrup',
  'Hyderabadi Chicken Biryani': 'Hyderabad dum spiced long grain rice chicken',
  'Idli Sambar': 'steamed soft rice cakes lentil stew south Indian breakfast',
  'Jeera Rice': 'cumin seasoned basmati rice',
  'Kadai Paneer': 'Indian wok cottage cheese pepper curry',
  'Kung Pao Chicken': 'Chinese wok tossed spicy chicken',
  'Lemon Rice': 'tangy citrus seasoned rice south Indian',
  'Masala Dosa': 'crispy fermented rice crepe potato filling south Indian',
  'Medu Vada': 'South Indian savory fried lentil doughnut',
  'Millet Khichdi':
    'one pot porridge of millet and lentils. A millet variation of rice and lentil khichdi',
  'Mutton Biryani': 'layered spiced basmati rice goat mutton',
  'Mysore Masala Dosa': 'Mysuru red chutney spicy crisp rice crepe stuffed potato',
  'Paneer Biryani': 'cottage cheese dum biryani spiced basmati rice',
  'Paneer Butter Masala': 'cottage cheese in creamy tomato gravy paneer makhani',
  'Paneer Tikka Salad':
    'paneer tikka salad bowl with grilled spiced cottage cheese. Tikka describes small pieces cooked on skewers',
  'Pani Puri': 'hollow crunchy shells with spiced water golgappa puchka',
  'Pav Bhaji': 'mashed vegetable curry buttered bread rolls Mumbai',
  'Peanut Chikki': 'groundnut jaggery brittle crunchy confection',
  'Prawn Curry': 'shrimp prawns seafood gravy',
  'Quinoa Salad': 'fresh grain salad quinoa bowl',
  Rasmalai: 'soft cheese patties in sweet milk Bengali dessert',
  'Rava Upma': 'savory semolina breakfast porridge suji',
  'Rogan Josh': 'Kashmiri aromatic red lamb curry',
  'Schezwan Fried Rice': 'Sichuan spicy wok fried rice',
  'Sprouts Chaat': 'sprouted beans tangy street snack salad',
  'Vada Pav': 'Mumbai potato fritter in a bread bun',
  'Veg Dum Biryani': 'vegetable dum biryani layered basmati rice',
  'Veg Hakka Noodles': 'Indo Chinese stir fried vegetable noodles',
  'Veg Manchurian': 'Indo Chinese fried vegetable balls in sauce',
  'Veg Thali': 'Indian platter assorted vegetables dal rice bread complete meal',
}
export const description = (name: string) => families[name] ?? name
export const familyName = (name: string) => name.split(' (')[0].trim()

// Canonical terms plus aliases across Hindi, Tamil, Kannada, Telugu, Bengali and Romanization.
export const vocabulary: Record<string, string[]> = {
  dosa: ['dosai', 'dosey', 'दोसा', 'डोसा', 'தோசை', 'ದೋಸೆ', 'దోసె'],
  masala: ['मसाला', 'மசாலா', 'ಮಸಾಲಾ', 'మసాలా', 'মসলা'],
  sambar: ['sambhar', 'sambaar', 'सांभर', 'सांबर', 'சாம்பார்', 'ಸಾಂಬಾರ್', 'సాంబారు', 'সাম্বার'],
  idli: ['idly', 'इडली', 'இட்லி', 'ಇಡ್ಲಿ', 'ఇడ్లీ'],
  biryani: ['biriyani', 'briyani', 'बिरयानी', 'बिरियानी', 'பிரியாணி', 'ಬಿರಿಯಾನಿ', 'బిర్యానీ', 'বিরিয়ানি'],
  paneer: ['panir', 'पनीर', 'பனீர்', 'ಪನೀರ್', 'పనీర్', 'পনির', 'cottage cheese'],
  chicken: ['murgh', 'murg', 'चिकन', 'மட்டக்கோழி', 'கோழி', 'ಕೋಳಿ', 'చికెన్'],
  egg: ['anda', 'अंडा', 'अण्डा', 'முட்டை', 'ಮೊಟ್ಟೆ', 'గుడ్డు'],
  potato: ['aloo', 'aalu', 'आलू', 'உருளைக்கிழங்கு', 'ಆಲೂಗಡ್ಡೆ', 'ఆలుగడ్డ'],
  chickpea: ['chana', 'channa', 'चना', 'கொண்டைக்கடலை', 'ಕಡಲೆ'],
  rice: ['chawal', 'चावल', 'சாதம்', 'அரிசி', 'ಅನ್ನ', 'అన్నం', 'ভাত'],
  lentil: ['daal', 'दाल', 'பருப்பு', 'ಬೇಳೆ', 'పప్పు'],
  'pani puri': [
    'gol gappe',
    'golgappa',
    'golgappe',
    'puchka',
    'phuchka',
    'pani poori',
    'पानी पुरी',
    'ফুচকা',
  ],
  'gulab jamun': ['gulaab jamun', 'गुलाब जामुन', 'குலாப் ஜாமுன்', 'గులాబ్ జామున్'],
  rasmalai: ['ras malai', 'रसमलाई', 'রসমালাই'],
  'pav bhaji': ['pao bhaji', 'पाव भाजी', 'पावभाजी'],
  'vada pav': ['wada pav', 'वडा पाव', 'वडापाव'],
  'dal makhani': ['दाल मखनी', 'दाल मक्खनी'],
  'hakka noodles': ['हक्का नूडल्स', 'हका नूडल्स'],
  yogurt: ['দই', 'दही', 'curd'],
  chinese: ['चायनीज़', 'चाइनीज', 'चीनी'],
  thali: ['थाली', 'தாலி', 'ಥಾಲಿ'],
  veg: ['वेज', 'शाकाहारी', 'साकाहारी', 'vej'],
  'egg fried rice': ['ডিম ভাজা ভাত', 'अंडा फ्राइड राइस'],
  'lemon rice': ['ನಿಂಬೆ ಚಿತ್ರಾನ್ನ', 'నిమ్మకాయ అన్నం', 'எலுமிச்சை சாதம்'],
  fish: ['machli', 'machhli', 'मछली', 'மீன்', 'ಮೀನು', 'చేప', 'মাছ'],
  prawn: ['shrimp', 'jhinga', 'झींगा', 'இறால்', 'రొయ్య'],
  crab: ['kekda', 'केकड़ा', 'நண்டு', 'ಏಡಿ', 'పీత'],
  millet: ['bajra', 'बाजरा', 'சிறுதானியம்', 'ಸಿರಿಧಾನ್ಯ'],
  peanut: ['groundnut', 'moongfali', 'मूंगफली', 'வேர்க்கடலை', 'ಕಡಲೆಕಾಯಿ'],
  khichdi: ['khichri', 'khichadi', 'खिचड़ी', 'खिचडी', 'খিচুড়ি'],
  paratha: ['parantha', 'पराठा', 'পরোটা'],
  'chole bhature': ['chhola bhatura', 'chhole bhature', 'छोले भटूरे'],
  cumin: ['jeera', 'zeera', 'जीरा', 'சீரகம்', 'ಜೀರಿಗೆ', 'జీలకర్ర'],
  noodles: ['नूडल्स', 'நூடுல்ஸ்', 'నూడుల్స్'],
  lemon: ['nimbu', 'नींबू', 'எலுமிச்சை', 'ನಿಂಬೆ', 'నిమ్మ'],
  dessert: ['mithai', 'meetha', 'मिठाई', 'இனிப்பு', 'ಸಿಹಿ', 'মিষ্টি'],
  wheat: ['gehun', 'गेहूं', 'गेंहू', 'கோதுமை', 'ಗೋಧಿ'],
  whey: ['whey protein', 'milk whey'],
  soy: ['soya', 'soybean', 'soybeans', 'सोयाबीन', 'சோயா', 'ಸೋಯಾ'],
  'dairy milk': ['cow milk', 'cow’s milk', 'दूध', 'பால்', 'ಹಾಲು'],
  almond: ['badam', 'बादाम', 'பாதாம்', 'ಬಾದಾಮಿ'],
  cashew: ['kaju', 'काजू', 'முந்திரி', 'ಗೋಡಂಬಿ'],
  walnut: ['akhrot', 'अखरोट'],
  semolina: ['suji', 'sooji', 'rava', 'सूजी', 'ரவா'],
  'fresh dairy cheese': ['dairy paneer', 'milk paneer'],
}
// Keep Unicode combining marks attached to their letters.
export function normalizeTerms(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}
const terms = Object.entries(vocabulary)
  .flatMap(([canonical, aliases]) =>
    aliases.map((alias) => [normalizeTerms(alias), canonical] as const),
  )
  .sort((a, b) => b[0].length - a[0].length)
export function translate(value: string) {
  let normalized = ' ' + normalizeTerms(value) + ' '
  for (const [alias, canonical] of terms)
    normalized = normalized.replaceAll(' ' + alias + ' ', ' ' + canonical + ' ')
  return normalized.trim().replace(/[\u0900-\u0d7f]+/gu, (word) =>
    Sanscript.t(word, '', 'iast', { syncope: true })
      .normalize('NFD')
      .replace(/\p{M}+/gu, ''),
  )
}
export function aliasesFor(text: string) {
  const words = ' ' + translate(text) + ' '
  return Object.entries(vocabulary)
    .filter(([name]) => words.includes(' ' + name + ' '))
    .map(([term, aliases]) => ({ term, aliases }))
}
export const dietaryDefinitions = {
  nonveg: 'All catalogue dietary classes',
  veg: 'Catalogue veg dishes',
  jain: 'Catalogue veg dishes marked Jain-friendly',
  eggetarian: 'Catalogue veg or egg dishes',
}

// Letter-pair overlap is used for transliterations whose common menu spelling differs from IAST.
export function transliterationMatch(query: string, family: string) {
  function key(s: string) {
    return s
      .toLowerCase()
      .replace(/[^a-z]/g, '')
      .replace(/(.)\1+/g, '$1')
      .replace(/sh/g, 's')
      .replace(/bh|dh|gh|kh|ph|th/g, (s) => s[0])
  }
  const grams = (s: string) =>
    new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)))
  const x = grams(key(query))
  if (x.size < 2) return 0
  let score = 0
  for (const term of [family, ...family.split(' ')]) {
    const y = grams(key(term))
    const hits = [...x].filter((g) => y.has(g)).length
    score = Math.max(score, (2 * hits) / (x.size + y.size))
  }
  return score
}

// Glossary-level relationships can explain known terminology. They never entail a
// particular recipe CONTAINS the corresponding ingredient or establish eligibility.
const menuGuidance = {
  source: 'FSSAI menu allergen guidance',
  url: 'https://fssai.gov.in/upload/uploadfiles/files/Guidance_Note_Labelling_23_02_2022.pdf#page=5',
}
const regulation = {
  source: 'FSSAI Labelling and Display Regulations',
  url: 'https://fssai.gov.in/docs/food-law/regulations/Comp_Labelling_Display_Version_IX_04_12_2026.pdf#page=19',
}
const wheyGuidance = {
  source: 'FDA food allergy label guidance',
  url: 'https://www.fda.gov/consumers/consumer-updates/have-food-allergies-read-label',
}
export const ingredientLinks = {
  peanut: { allergen: 'peanut', ...menuGuidance },
  'dairy milk': { allergen: 'dairy', ...menuGuidance },
  'fresh dairy cheese': { allergen: 'dairy', ...regulation },
  whey: { allergen: 'dairy', ...wheyGuidance },
  egg: { allergen: 'egg', ...menuGuidance },
  soy: { allergen: 'soy', ...menuGuidance },
  wheat: { allergen: 'gluten', ...menuGuidance },
  almond: { allergen: 'tree_nut', ...regulation },
  cashew: { allergen: 'tree_nut', ...regulation },
  walnut: { allergen: 'tree_nut', ...regulation },
  prawn: { allergen: 'shellfish', ...menuGuidance },
  crab: { allergen: 'shellfish', ...menuGuidance },
} as const
export function ingredientLink(term: string) {
  return Object.hasOwn(ingredientLinks, term)
    ? ingredientLinks[term as keyof typeof ingredientLinks]
    : undefined
}
export function relatedFamilies(family: string, choices: string[]) {
  const terms = (name: string) =>
    new Set(
      translate(name + ' ' + description(name))
        .split(' ')
        .filter((word) => word.length > 3),
    )
  const key = terms(family)
  return choices
    .filter((n) => n !== family)
    .map((n) => {
      const other = terms(n)
      const overlap = [...other].filter((t) => key.has(t)).length
      return { name: n, similarity: overlap / Math.max(1, key.size + other.size - overlap) }
    })
    .filter((row) => row.similarity >= 0.13)
    .sort((a, b) => b.similarity - a.similarity || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((x) => x.name)
}
