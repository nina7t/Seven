/**
 * Chansons de Noël que leur titre ne trahit pas (cf. isChristmas, filters.js).
 * « artiste|titre » ou « artiste|album » quand le titre seul désignerait aussi
 * une chanson ordinaire. Accents, casse, ponctuation et parenthèses sont ignorés.
 */
const SONGS = [
  // Pop, rock, soul
  'Underneath the Tree', 'Fairytale of New York', "It's the Most Wonderful Time of the Year", 'Oi to the World',
  'Stop the Cavalry', "Mary's Boy Child", 'My Only Wish', 'The Man With the Bag', 'Soul Cake', 'A Spaceman Came Travelling',
  "Saviour's Day", 'December 25th', "One I've Been Missing", "The Season's Upon Us", 'Little Saint Nick',
  "You're a Mean One, Mr. Grinch", 'Home for the Holidays', "There's No Place Like Home for the Holidays",
  'Happy Holiday', 'Happy Holidays', 'When a Child Is Born', 'Ring Out, Solstice Bells', 'Pretty Paper', 'Mele Kalikimaka',
  'My Two Front Teeth', 'Twinkle Twinkle Little Me', 'One More Sleep', "Ain't No Chimneys in the Projects",
  'Every Day Will Be Like a Holiday', 'Hey Mister Snowman', 'A Warm Little Home on a Hill', 'Bedtime for Toys',
  'The Day That Love Began', 'Purple Snowflakes', 'Candy Cane Lane', 'Back Door Santa', 'Cold December Night',
  'Caroling, Caroling', 'Up on the Housetop', 'Jolly Old St. Nicholas', 'Parade of the Wooden Soldiers', 'The Polar Express', 'Big Bulbs', 'Filthy Richmas',
  // Chants traditionnels
  'God Rest Ye Merry Gentlemen', 'God Rest You Merry Gentlemen', 'Good King Wenceslas', 'O Little Town of Bethlehem',
  'In Dulci Jubilo', 'Angels We Have Heard on High', 'What Child Is This', 'O Tannenbaum', 'Go Tell It on the Mountain',
  "Gabriel's Message", 'There Is No Rose of Such Virtue', 'Away in a Manger', 'We Three Kings', 'We Three Kings of Orient Are',
  'Ding Dong Merrily on High', 'In the Bleak Midwinter', "Once in Royal David's City", 'Coventry Carol', 'Wexford Carol',
  'O Come, O Come, Emmanuel', 'Adeste Fideles', 'Buon Natale', 'Les anges dans nos campagnes', "Entre le bœuf et l'âne gris", "Entre le boeuf et l'âne gris",
  // Titres partagés avec des chansons ordinaires
  'Sia|Snowman', 'Sia|Ho Ho Ho', 'Ava Max|1 Wish', 'The Pretenders|2000 Miles', 'Coldplay|2000 Miles',
  "Queen|A Winter's Tale", "David Essex|A Winter's Tale", 'Sara Bareilles|Winter Song', 'Ingrid Michaelson|Winter Song',
  'Sabrina Carpenter|buy me presents', 'Josh Groban|Believe', 'Mariah Carey|Joy to the World',
  'Whitney Houston|Joy to the World', 'Aretha Franklin|Joy to the World', 'Nat King Cole|Joy to the World'
];

const ALBUMS = [
  "If On a Winter's Night", 'Wrapped in Red', 'Wilde Winter Songbook', 'Midwinter Graces', 'These Are Special Times',
  "It's a Holiday Soul Party", 'Holiday for Swing!', 'Carols After Hours', 'One Wish: The Holiday Album',
  'Here We Come A-Caroling', 'Warmer in the Winter', 'Winter Carols', 'The Season for Miracles',
  'Enya|And Winter Came', 'Dean Martin|A Winter Romance', 'Sarah McLachlan|Wintersong', 'Sabrina Carpenter|fruitcake',
  'Mindy Smith|My Holiday', 'Alicia Keys|Santa Baby', 'Earth, Wind & Fire|Holiday'
];

module.exports = { SONGS, ALBUMS };
