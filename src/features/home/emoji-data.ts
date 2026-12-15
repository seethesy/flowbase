// The basic emoji library: about 150 common emoji in six tabs, each
// with the names the search box and the `:` suggestions match. Loaded only
// when the picker opens (emoji-picker.tsx imports it lazily), so the app
// chunk stays within its budget. Emoji are plain text in a message.

export type EmojiGroup = { key: string; label: string; emoji: [string, string][] };

export const emojiGroups: EmojiGroup[] = [
  {
    key: "smileys",
    label: "Smileys",
    emoji: [
      ["😀", "grinning smile happy"], ["😃", "smiley big smile"], ["😄", "smile grin happy"], ["😁", "beaming grin"],
      ["😆", "laughing squint"], ["😅", "sweat smile relief"], ["🤣", "rofl rolling laughing"], ["😂", "joy tears laughing"],
      ["🙂", "slight smile"], ["😉", "wink"], ["😊", "blush smiling eyes"], ["😇", "innocent halo angel"],
      ["🥰", "hearts love smiling"], ["😍", "heart eyes love"], ["🤩", "star struck wow"], ["😘", "kiss blowing"],
      ["😋", "yum delicious tasty"], ["😛", "tongue"], ["😜", "winking tongue silly"], ["🤪", "zany crazy"],
      ["🤔", "thinking hmm"], ["🤫", "shushing quiet"], ["🤭", "hand over mouth giggle"], ["😐", "neutral meh"],
      ["😑", "expressionless"], ["😶", "no mouth silent"], ["🙄", "eye roll"], ["😏", "smirk"],
      ["😒", "unamused"], ["😬", "grimace awkward"], ["😌", "relieved calm"], ["😔", "pensive sad"],
      ["😴", "sleeping zzz tired"], ["🤒", "sick thermometer ill"], ["🤕", "injured bandage hurt"], ["🤢", "nauseated sick"],
      ["🥵", "hot sweating heat"], ["🥶", "cold freezing"], ["😎", "cool sunglasses"], ["🤓", "nerd glasses"],
      ["😕", "confused"], ["😟", "worried"], ["🙁", "frown sad"], ["😮", "open mouth surprised"],
      ["😲", "astonished shocked"], ["😳", "flushed embarrassed"], ["🥺", "pleading puppy eyes"], ["😢", "crying tear sad"],
      ["😭", "sobbing crying loudly"], ["😤", "huffing steam frustrated"], ["😠", "angry"], ["😡", "rage mad furious"],
      ["🤯", "mind blown exploding head"], ["😱", "scream fear"], ["🥳", "party face celebrate"], ["🤗", "hug hugging"],
    ],
  },
  {
    key: "people",
    label: "People",
    emoji: [
      ["👍", "thumbs up yes ok like"], ["👎", "thumbs down no dislike"], ["👌", "ok hand perfect"], ["✌️", "victory peace"],
      ["🤞", "fingers crossed luck"], ["🤟", "love you gesture"], ["🤘", "rock on horns"], ["👋", "wave hello bye hi"],
      ["🙏", "pray please thanks folded hands"], ["👏", "clap applause"], ["🙌", "raised hands hooray"], ["🤝", "handshake deal"],
      ["💪", "flex muscle strong"], ["🫶", "heart hands"], ["👀", "eyes looking"], ["🙈", "see no evil monkey"],
      ["🧑‍🍳", "cook chef kitchen"], ["👩‍🍳", "woman cook chef"], ["👨‍🍳", "man cook chef"], ["🧑‍💼", "office worker"],
      ["🚶", "walking person"], ["🏃", "running person hurry"], ["💃", "dancer dancing"], ["🕺", "man dancing"],
      ["🤷", "shrug"], ["🤦", "facepalm"], ["🙋", "raising hand volunteer"], ["🫡", "salute"],
    ],
  },
  {
    key: "food",
    label: "Food & drink",
    emoji: [
      ["🍕", "pizza"], ["🍔", "burger hamburger"], ["🌮", "taco"], ["🌯", "burrito"],
      ["🥗", "salad green"], ["🍝", "pasta spaghetti"], ["🍜", "noodles ramen soup"], ["🍲", "stew pot"],
      ["🍣", "sushi"], ["🍤", "shrimp fried"], ["🥩", "steak meat"], ["🍗", "chicken poultry leg"],
      ["🥪", "sandwich"], ["🧀", "cheese"], ["🥚", "egg"], ["🍳", "cooking frying pan"],
      ["🥐", "croissant"], ["🥖", "baguette bread"], ["🧁", "cupcake"], ["🎂", "birthday cake"],
      ["🍰", "cake slice"], ["🍪", "cookie"], ["🍩", "donut doughnut"], ["🍫", "chocolate"],
      ["🍓", "strawberry"], ["🍇", "grapes"], ["🍋", "lemon"], ["🥑", "avocado"],
      ["☕", "coffee hot drink"], ["🍵", "tea"], ["🥤", "cup straw soda"], ["🧃", "juice box"],
      ["🍷", "wine glass"], ["🍺", "beer"], ["🥂", "clinking glasses cheers champagne"], ["🍸", "cocktail martini"],
      ["🧊", "ice cube"], ["🍽️", "plate fork knife dinner"], ["🥄", "spoon"], ["🔪", "knife"],
    ],
  },
  {
    key: "celebration",
    label: "Celebration",
    emoji: [
      ["🎉", "party popper tada celebrate congratulations"], ["🎊", "confetti ball"], ["🎈", "balloon"], ["🎁", "gift present"],
      ["🎀", "ribbon bow"], ["🎄", "christmas tree"], ["🎃", "pumpkin halloween"], ["🎆", "fireworks"],
      ["✨", "sparkles"], ["🌟", "glowing star"], ["⭐", "star"], ["🏆", "trophy winner"],
      ["🥇", "gold medal first"], ["💐", "bouquet flowers"], ["🌹", "rose"], ["🌸", "cherry blossom"],
      ["💍", "ring wedding engagement"], ["👰", "bride wedding"], ["🤵", "groom tuxedo wedding"], ["🎓", "graduation cap"],
      ["🎶", "music notes"], ["🎤", "microphone karaoke"], ["🎵", "musical note"], ["🥁", "drum"],
    ],
  },
  {
    key: "objects",
    label: "Objects",
    emoji: [
      ["📅", "calendar date"], ["📆", "tear off calendar"], ["⏰", "alarm clock"], ["⏳", "hourglass time"],
      ["📍", "pin location"], ["🗺️", "map"], ["🚚", "truck delivery"], ["🚗", "car"],
      ["📦", "package box"], ["🧾", "receipt invoice"], ["💰", "money bag"], ["💳", "credit card"],
      ["📞", "phone call"], ["📧", "email envelope"], ["📝", "memo note"], ["📋", "clipboard"],
      ["📌", "pushpin"], ["🔑", "key"], ["🔒", "locked"], ["🛒", "shopping cart"],
      ["🧹", "broom clean"], ["🧼", "soap wash"], ["🪑", "chair"], ["🛠️", "tools hammer wrench"],
      ["🔥", "fire hot lit"], ["💡", "light bulb idea"], ["⚡", "lightning fast"], ["🌧️", "rain cloud weather"],
      ["☀️", "sun sunny"], ["❄️", "snowflake cold"], ["🌈", "rainbow"], ["🍀", "four leaf clover luck"],
    ],
  },
  {
    key: "symbols",
    label: "Symbols",
    emoji: [
      ["❤️", "red heart love"], ["🧡", "orange heart"], ["💛", "yellow heart"], ["💚", "green heart"],
      ["💙", "blue heart"], ["💜", "purple heart"], ["🖤", "black heart"], ["💔", "broken heart"],
      ["✅", "check mark done yes"], ["❌", "cross mark no"], ["❗", "exclamation important"], ["❓", "question"],
      ["⚠️", "warning caution"], ["🚫", "prohibited no"], ["💯", "hundred points"], ["🔔", "bell notification"],
      ["➡️", "arrow right"], ["⬅️", "arrow left"], ["🔁", "repeat"], ["⏩", "fast forward"],
      ["🆗", "ok button"], ["🆕", "new button"], ["🔜", "soon"], ["🔝", "top"],
    ],
  },
];

// Every emoji with its names, for search and `:` suggestions.
export const allEmoji: { emoji: string; names: string }[] = emojiGroups.flatMap((group) =>
  group.emoji.map(([emoji, names]) => ({ emoji, names })),
);

// The emoji whose names match a search (two letters or more); a name that
// starts with the search comes first.
export function searchEmoji(query: string, limit = 24) {
  const text = query.trim().toLowerCase();
  if (text.length < 2) return [];
  const starts = allEmoji.filter((each) => each.names.split(" ").some((name) => name.startsWith(text)));
  const contains = allEmoji.filter((each) => !starts.includes(each) && each.names.includes(text));
  return [...starts, ...contains].slice(0, limit);
}
