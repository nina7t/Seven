// Page d'un genre (« Jazz »), sur le modèle de Spotify relevé sur Android le
// 22/12/2026 : playlists recommandées, nouveautés (albums), ambiances et moments,
// icônes (les « This Is » de Spotify ; ici les « 100% » des éditeurs Deezer).
// Les pochettes de Deezer portent son logo : on envoie une photo d'artiste, et
// l'app compose la pochette.
const CONFIG = require('./config');
const cache = require('./cache');
const deezer = require('./providers/deezer');
const { findGenre } = require('./genres');

const PAGE_TTL_MS = 6 * 60 * 60 * 1000;
const PARTIAL_TTL_MS = 60 * 1000;     // réponse incomplète (quota Deezer) : on réessaie vite
const PARALLEL = 6;                   // quota Deezer : 50 appels par 5 s, partagé avec le reste
const ALBUM_TRIES = 16;
const ALBUM_LIMIT = 12;
const NEW_FOR_DAYS = 365;
const PHOTO_TRIES = 4;

// `of` : « Les icônes … ». `fresh` : sélection de nouveautés d'où viennent les albums.
// `moments` et `icons` : playlists d'éditeurs Deezer relues le 22/12/2026 ;
// une icône = [playlist, artiste, photo].
const PAGES = {
  'rap-fr': {
    of: 'du rap français', fresh: 1071669561,
    moments: [1351827495, 949523665, 11295918164, 3830830902, 1605267425, 13134487943],
    icons: [[5709242102, 'PNL', '9277fdce45b79945918c24f69cb6e8e3'], [2314901342, 'Booba', '38b687e97c6874e744d305ef2ca8d0d0'], [4245191102, 'Damso', 'f1a596b126611260994271ce4cb54bb0'], [7955741342, 'IAM', 'b9c2f09d7fd9dc2fd0030048b897cdeb'], [6021379004, 'Nekfeu', '0c093e137a288db8d08133ecf092c213'], [6786773084, 'SCH', '50e50c8c9204a9bb953303de2ff52fe8'], [6298147704, 'Ninho', '7601c5c0e2bd16cb585898316fd0dfec'], [1385038995, 'Orelsan', 'cb21b6617783e6050240ba76ca9b3034'], [6051368644, 'Jul', '16eb681d72934d4db17088dfc216669d'], [7615948642, 'MC Solaar', 'eb6e0984cbeb0ee73371502692da226f']]
  },
  'rap-us': {
    of: 'du rap US', fresh: 6682665064,
    moments: [4016878622, 10581717182, 12866201461, 5172233424, 1677006641],
    icons: [[5363150822, 'Kendrick Lamar', 'be0a7c550567f4af0ed202d7235b74d6'], [7615938682, '2Pac', 'dc2743d871b5935004292eed2cd55f68'], [3645740262, 'Eminem', '0f30bbd33a680030054af004d698d6ac'], [6196997484, 'The Notorious B.I.G.', '87e928a899c183eb10f1da14db7485dd'], [4697063924, 'Drake', 'eb0ed5b21d1ea5af021fc074ded0e91f'], [7615945022, 'Nas', 'f6e4f9d1f6be43c36339a9a96dcee725'], [727695605, 'JAY Z', 'a59aabd18e84d732ce3b9f6f5c4e5f50'], [7057997604, 'Travis Scott', '8d8316146026d7e6ce377e314536df62'], [3132364622, 'Snoop Dogg', 'ecee555cd9f4af2617272852ff8562d2'], [6982120444, '50 Cent', '58da3cca2d598e43c7a7823cf75277e5']]
  },
  'pop': {
    of: 'de la pop', fresh: 1282483245,
    moments: [1386209585, 1964085082, 1282523285, 1274663331, 1386208615, 759282441],
    icons: [[1954158102, 'Michael Jackson', '97fae13b2b30e4aec2e8c9e0c7839d92'], [3457141922, 'Madonna', '62896581ffe80588d00fdf89667adb02'], [4880867664, 'Dua Lipa', '877872aaf75694f11d53c318700ab2b5'], [4422627442, 'ABBA', '1cd9c41f13f3114367692383758be3c1'], [4697225044, 'Lady Gaga', '7565262f7661b0d762621a8d69ba6f49'], [3110421322, 'Rihanna', 'b78cdc205fae2641b89208e78b30e1b3'], [3227703762, 'Taylor Swift', 'cc2495870fe1a792ad0cdb05501ad5ec'], [4696657044, 'Britney Spears', 'caea45732bb52679494602c60430435a'], [1073616751, 'Coldplay', '3087954bca22f306324912e5ac8375c3'], [5627561402, 'Billie Eilish', '8eab1a9a644889aabaca1e193e05f984']]
  },
  'rnb': {
    of: 'du R&B', fresh: 2021225582,
    moments: [3196481502, 5416038362, 4160013622, 1699545511, 12735700741],
    icons: [[3110422662, 'The Weeknd', '581693b4724a7fcfa754455101e13a44'], [4191304002, 'Beyoncé', '0aa9d669be4e7310b8647afae37ffaab'], [6709651284, 'USHER', '7c25d479052a51ecc4674eae6e4c1c27'], [6552639284, 'Alicia Keys', 'a93317808f3d049e5abe7cf72ffe786f'], [9111228122, 'Aaliyah', '42c7ede13067c70b40599b1a0f01399e'], [7615937922, 'Mary J. Blige', 'ac0e5c2a7fa62aa9d8aa87e3cd66fe3c'], [7615946502, 'Destiny’s Child', 'c4df3f91071844856d335bacd4017696'], [7615950122, 'SZA', '8ced041da2bed70d5715f0860956169b'], [6096531184, 'Chris Brown', '0ace078361ed30f1179e3fdba22932af'], [6708652884, 'Frank Ocean', '882155c08dc31d6464d6d580083c968c']]
  },
  'chanson': {
    of: 'de la chanson', fresh: 957995855,
    lists: [700895155, 1420459465, 1189520191, 957995855, 1139670951],
    moments: [2295638322, 1295010615, 1682657281, 1626235655, 791349661],
    icons: [[6677373164, 'Stromae', '3634186855460543a9476870a912a31a'], [906295565, 'Jacques Brel', '4996bc1c839c7e5edc29627cf36dec93'], [8944127042, 'Edith Piaf', '242534322478decb42a2df37f712bbac'], [761191911, 'Serge Gainsbourg', '40e6ae825b053b13a20c60f13f2109d4'], [7456236144, 'Georges Brassens', 'c1d1e7f0defadb4566e59e8f19fcd45e'], [1109315531, 'Charles Aznavour', '9cb3ce4b3b8e3f13466a7c51cff155dd'], [7430352684, 'Barbara', 'e8ef06209633becb11f05c860e4839c5'], [3963966742, 'France Gall', '53b44171f3b21d4f0c0d5bf5e7efb934'], [3593556242, 'Francis Cabrel', '86f9cb01fec4d49be7df74c2cd7ee9cb'], [2298422922, 'Véronique Sanson', '7e8074e4661e687337cb2b19dba4f487']]
  },
  'afro': {
    of: 'de l’afro', fresh: 1257036831,
    moments: [7437750224, 10567515462, 7457224544, 6091186264, 5547687782, 12934487663],
    icons: [[6442945584, 'Burna Boy', 'ad15b7f03325752d60db9e4d39c079ae'], [5661686682, 'WizKid', '171332ffcaa66c2b5583d7630297be88'], [7615936802, 'Davido', 'bb20fa59263d537ce7a27160b8471aed'], [6298161304, 'Aya Nakamura', 'c8bca3e6aed3da8de8cbe0edd91bc156'], [8113635682, 'Fela Kuti', 'fb1b3f9d26c476f2d96dc0cde3b9aa80'], [6453845784, 'Tiwa Savage', '000b73b13a9770fc7820ae0bf91607b4'], [8818703842, 'Magic System', 'de7ce17218a913079da4d45d53ada004'], [6190626464, 'Dadju', 'cc3b1efce691fc86644748dba8affa21'], [8870941882, 'Rema', '45262002b65a0bb0157aff134106c72b'], [8878334122, 'Youssou N’Dour', '325ed955a75ba8e04a3d1334493a1e44']]
  },
  'rock': {
    of: 'du rock', fresh: 1306978785,
    moments: [3126664682, 1578812305, 2865616602, 1437011185, 8027597282, 9932190302],
    icons: [[4696861764, 'Queen', '71eeb9e2eeb375df35a3c0654a5a01ab'], [4335725186, 'Nirvana', '3ec5542ff520ee74e2befdaba32ef2ef'], [1516635421, 'The Beatles', '16925ed8f96eb621ecd56c2c8ba3da6e'], [4703627024, 'The Rolling Stones', 'cac467bef484959b4ad503c4cb7ef83d'], [3573897602, 'Pink Floyd', '0aaad29662a33e33350f999d6b26e517'], [1188894011, 'David Bowie', '8301a6a09a24f4bb35950c59717defa0'], [4072577822, 'Led Zeppelin', '2cf138b96a63da677ac6fb79846607c8'], [1286722045, 'AC/DC', '7dbc950be70f997ba0cd2b39de7f2aa7'], [3224256262, 'Indochine', '979737d7f35c3321476ca368d344a7e7'], [7532512422, 'Téléphone', '515ab34a37147cc6ba275294b58bb3c8']]
  },
  'electro': {
    of: 'de l’électro', fresh: 2143562442,
    moments: [1343868385, 8796231582, 834285741, 943229685, 10153594502],
    icons: [[3133294742, 'Daft Punk', '638e69b9caaf9f9f3f8826febea7b543'], [3133294202, 'Justice', '3dca9fb58e93ea3901c2e8e50cf130a7'], [5538498002, 'Kraftwerk', '12e1b0bf93eae2b9b1c3ad7dc6a0fcd4'], [7615941082, 'Moby', '86732eeaa43262de069adc6edf22ea3b'], [5415469222, 'The Chemical Brothers', '5294e68e9ef4f0359237935a4b8388f2'], [7615943902, 'Massive Attack', '3bfbf74ea27b926ba5376ea381f51d0b'], [9165126942, 'Air', '3422c03685935024ad0db1607b74d18b'], [8547961182, 'Jean-Michel Jarre', '3ea16ff83d0129f38755b0c2454e1731'], [9590804382, 'Kavinsky', '109f6a90627dbcf043def392d50b0c72'], [4754419644, 'Aphex Twin', '22545b72e8b8eecd902824d600badcf3']]
  },
  'soul-funk': {
    of: 'de la soul et du funk', fresh: 1746835762,
    moments: [4485213484, 1950386602, 2043078724, 2497170044, 11031322722],
    icons: [[4986784044, 'Marvin Gaye', '149cf44d269d34d3277b97ea1b907366'], [5041772564, 'Stevie Wonder', 'b8138428e7b0ce78843106b4b83d4e77'], [3751823682, 'Aretha Franklin', '4453648f7e780028c2be766b21474223'], [7090313244, 'James Brown', 'c9629ef2cc26ee5559900063aac52ffd'], [3996632842, 'Otis Redding', '8db430bd07e5bc668ed64fb6db90f4e4'], [2785784924, 'Prince', '85eec086152fb01d873ccdb0810e2660'], [9547741882, 'Al Green', '87275264cd9f1ba45e8f1116deac4f60'], [7615943822, 'Earth, Wind & Fire', '0be4c99a97b1073be467961c5d02acc6'], [6065606904, 'Amy Winehouse', '0cacb43a576b031eb169cca27171c1f5'], [7615950062, 'Sade', '61ef9f8e27a31325d45f8623fe3000c6']]
  },
  'jazz': {
    of: 'du jazz', fresh: 2138566342,
    lists: [1615514485, 1721215521, 2138566342, 3530284002],   // la radio a ses propres sources, plus strictes
    moments: [7391033164, 1914526462, 1311336155, 1675392701, 5314690902, 11052544142],
    icons: [[4138398822, 'Nina Simone', 'b165a74366ee734abd789180099e129d'], [4834118284, 'Miles Davis', '8d13c0527064ba50cf0d0873f4f574dc'], [5894051404, 'John Coltrane', '118a6e466d06d005b3356d697e7e1c0b'], [4862838504, 'Louis Armstrong', '4183bdf530dc33a0c3d82af440bb6f8d'], [4353962406, 'Ella Fitzgerald', '0250af414d882062b1a77aa9521b7331'], [5890906664, 'Billie Holiday', '6ef0c8b38d744ab219951165cd52e595'], [11836281821, 'Chet Baker', '1db6e0b95901b33157683a092b3ab247'], [5898775564, 'Duke Ellington', '4cfcffb287a0571512c69a923df31dbd'], [5052765908, 'Herbie Hancock', 'afa7dfde3e193b870dd79bd4cedb5e03'], [4986743024, 'Frank Sinatra', 'e2d560415c3a2f695a8a04af20d313a0']]
  },
  'indie': {
    of: 'de l’indie', fresh: 1402845615,
    moments: [2296059482, 7524846162, 2558779444, 959141815, 9372936102, 4169110262],
    icons: [[5516995842, 'Tame Impala', '879015e713cc6ad6ffaeec154c027505'], [3184748882, 'Radiohead', '0d58cfbc90f2e776608bcdc0c45a4711'], [6721382564, 'The Strokes', '88e8ecd06aae5cd69d414af57a67f339'], [2931542082, 'Gorillaz', 'ebbb1c133ed0220c714b9ed5d254561f'], [7615945662, 'Pixies', '521844a11b4e92f9ace7a6374c68ae7e'], [7615937542, 'The xx', '09139a1450a61a2e5c8cac87cd01ea7f'], [7344972244, 'Phoenix', 'f89bd9be6606ebda61eaa21ebc00dbe1'], [4891144224, 'Interpol', 'ca11e5724bfd7be68c0db67ee474bc9f'], [10610982222, 'Beach House', 'bab7f5aedc71370b598262e065d3a0ef'], [3110419262, 'Lana Del Rey', '8994d3be1a59a72f887f1f8afd2d4c6c']]
  },
  'latino': {
    of: 'de la musique latino', fresh: 3279798822,
    moments: [11053001222, 2276366266, 1042888117, 254227453, 900886205, 11278829844],
    icons: [[4962683744, 'Bad Bunny', '044a3f315b041864887a8dd8709e6926'], [5661621622, 'ROSALÍA', '96636156440182f1e7db3f77d39e6545'], [4549247104, 'Shakira', '69c569506a8ff6ab0edfecbd1adf94b0'], [5406370602, 'J Balvin', '325eaa46bc25052d0e3d549d60cc8225'], [7615946842, 'KAROL G', '5b0aab23f8d2856951a92f3a9faf70e3'], [5406409242, 'Daddy Yankee', 'a4f77d40d68cf544e74883b2bd904fce'], [6709293624, 'Celia Cruz', '5a6cd58bd486692e31b03702bfeb41bc'], [1950900046, 'Marc Anthony', 'fc838a70027abfd9b9d0f8906f2a1421'], [7615947422, 'Buena Vista Social Club', '1f40462e4b7cf34267fdae760a8d7299'], [5298805942, 'Maluma', '69defce1be19bb2abf80cb7b1d936cdc']]
  },
  'reggae': {
    of: 'du reggae', fresh: 2042023484,
    moments: [1295485847, 1295420707, 7134994004, 1973876342, 2199389622, 8998390102],
    icons: [[2221901322, 'Bob Marley', 'c8241e15efdefa9465c7b470643efb3b'], [6099223464, 'Peter Tosh', '31c0c1dfc699039efb7921adeed33721'], [14590592921, 'Jimmy Cliff', '686b0d6e829a9067ad2d9071d5e2f421'], [7615949982, 'Alpha Blondy', '794f26a0b0d585bdcc459f85f1c9215c'], [8850298122, 'Tiken Jah Fakoly', '022432c6247637242f6341a38c9c6162'], [5994888024, 'Burning Spear', '4f27353e1c50dec9244c812b44311b71'], [5997647084, 'Sean Paul', '043332be51a1a67cb0a363ea88475a41'], [5955511964, 'Damian Marley', 'd27261447e867f19e1c148421d3784f6'], [6099172744, 'UB40', '34597ff32e5aee508f3d6681712518a3'], [5935597284, 'Dub Inc', '89a431564171d519ae0ce7953f230c36']]
  },
  'zouk': {
    of: 'du zouk', fresh: 15856109281,
    moments: [11556358124, 12906321943, 12993355223],
    icons: [[8629065342, 'Kassav’', '9bfd59b38b9d174b00e2bc166d80f933'], [11039058842, 'Slaï', '1b8df7d67ca537b24f91e75c72ee2ad0'], [11039074502, 'Fanny J', 'a7e09b4929915b06b7c6fe211aeb0b95'], [11039140842, 'Kaysha', 'c862339f5456cbadd5f6eb1d77306981'], [8741881042, 'Joé Dwet Filé', '3b19d72f5575c99e6cbbf45a236ddfeb'], [11039064362, 'Perle Lama', '61880cf6181eaca47ab4af2da8260c65']]
  },
  'house': {
    of: 'de la house', fresh: 6090195324,
    moments: [1371651955, 10344113442, 10738860742, 9247435102, 12673058961, 11340708804],
    icons: [[7615942582, 'Bob Sinclar', 'ea0b8cd4c1ba63cc562857b9710a0a30'], [8639950502, 'Frankie Knuckles', '931a6bf7a67be3d0d0b9eee08f83afd2'], [7970492022, 'Peggy Gou', '5a7ecd46b78038fbc212012fca631cc8'], [7615942182, 'Disclosure', '83aa8d9bb361fe039ee1caf0488eb0c1'], [15229097103, 'Kerri Chandler', '03e419d90076baed9b7934dd043873b2'], [3133296022, 'Calvin Harris', 'a53031d02dc2f8a8eb15d117c015d5eb'], [3067981882, 'David Guetta', '2d527fa03e106ed82a28f161694278d3'], [13690481281, 'Fisher', '86e22d6af3b1dbef69c9134a701a1e28'], [11735614964, 'Folamour', 'fa146f88e52be71be263bb97093232cf'], [9742012442, 'Purple Disco Machine', '6d144ec40e8d8ce280eacfe16b3010e3']]
  },
  'techno': {
    of: 'de la techno', fresh: 2021502402,
    lists: [10578670022, 1275756721, 2021502402, 13577698981],
    moments: [1370747195, 15074329443, 10681673102],
    icons: [[8795387182, 'Charlotte de Witte', 'e9fa1d3d578c32f2a5786f0d6d932649'], [8793289622, 'Amelie Lens', '1660fae3331d94973c21fd212978ae92'], [8900521602, 'Carl Cox', 'd3d9f5bf4750e23c5a2e879327c2d446'], [8854900322, 'Laurent Garnier', 'f76b69c0318aad4c801eca204def776f'], [7615941382, 'Paul Kalkbrenner', 'd3180b33575d922741dd974f629b0a8c'], [10874884922, 'Gesaffelstein', '22f60c024a2c30a8f5fadfe20345166b'], [7875277462, 'Nina Kraviz', 'cec628b7f263df4445616c7f773721e7'], [9742002122, 'Boris Brejcha', '69f2399d6c52b779977b72cafbed04e3'], [9050232502, 'Vitalic', 'f3186ae39c4547bef030ae35bfce56b0'], [9742009302, 'Richie Hawtin', 'f9977b35e4579e7fec01e84ea5c52941']]
  },
  'disco': {
    of: 'du disco', fresh: 2349326262,
    moments: [7059142124, 7576032782, 8494017822],
    icons: [[7615944582, 'Donna Summer', 'b3271556a1d2663709d30a16265eb4da'], [3251928682, 'Bee Gees', '561402d0ce91b933f86b61ce9050c913'], [7615938582, 'Boney M.', '8f99753cb83e8cb5142295ea08ed70be'], [10845539482, 'Gloria Gaynor', 'cffc00c4b0d8fab9028bf189256332c5'], [10084928402, 'Cerrone', '82aec869909f3ff8098ad757aaac534c'], [13855353101, 'Village People', 'b1c555525ead7a72f865c3d9152e48b9'], [7615942762, 'Kool & The Gang', '7e54d1367eead3e16f435e6d088c9269'], [7615949782, 'Diana Ross', 'ebe2c56e022f8ab92bbe03a6f936785d'], [8899628722, 'Sister Sledge', '7494d0b11703d8c458daf9b4938124ec'], [9547754002, 'Barry White', 'e5ed16bbba821c452cc3bd09cb3c2e31']]
  },
  'metal': {
    of: 'du metal', fresh: 1050179021,
    moments: [8945005062, 1699193531, 10857536122, 1376669717, 761604441, 1294679255],
    icons: [[2456031902, 'Metallica', '056578a9c2007f69ce198c81875eca41'], [1350892845, 'Iron Maiden', '497e5e47668e13a3fb1312a4754eaa65'], [5934825004, 'Slipknot', 'd1a3db36015dd98615f42a5441dcf2f5'], [5476370562, 'Rammstein', 'f22cac6a41e838f54d2c7b4ea47b5f94'], [6110057324, 'Gojira', 'e144a10ac405b4a1173aa06ea41610b9'], [7615948522, 'Black Sabbath', '91ab912207e1dc0b20ef53dc751e4aff'], [3112881802, 'System of a Down', '67460cdb0b52bfde1b807650958058d6'], [1402797915, 'Motörhead', 'a090dbddedf12db9d8caa9bd7b0bda4b'], [1350935955, 'Slayer', '1417e7db6c37490103a23197228c2c4f'], [6518427204, 'Korn', '77c9598025a4f29d7c4d070fbde6a0c8']]
  },
  'k-pop': {
    of: 'de la K-pop', fresh: 12244134951,
    moments: [11239836364, 7482846624, 11240284144, 10281438842, 8954525442],
    icons: [[4884313904, 'BTS', 'b5c64fa8216ca158e52b4d88bd9388ff'], [7492050604, 'BLACKPINK', '89675729453893a91be35bde691050ff'], [7615948002, 'Stray Kids', '5cba9e96cd7a44955d47ff3d7eb16ef3'], [5583180182, 'TWICE', '1f4acadade675899b7f775ae4ac67faa'], [8179152742, 'EXO', 'f2fa89ff99805404c7443bed2bcc3c71'], [7397512224, 'Red Velvet', '0ab9b143b0b0088987ec777029915bab'], [8764435582, 'SEVENTEEN', 'f24702900c1454ea23c573a3eed5b149'], [11221338964, 'aespa', 'c963d7469a999feb764ad6f16c31dd74'], [5917329624, 'Bigbang', '1f09fa3c31374febb3e7ddd519b06230'], [11538846124, 'NewJeans', '0866c2c1d7d00879f5db46ddc1250db8']]
  },
  'blues': {
    of: 'du blues', fresh: 9136394502,
    lists: [1767932902, 2138664862, 9136394502, 3901150882],
    moments: [2449519082, 2349753102, 4138401682],
    icons: [[8241051282, 'B.B. King', '973c19d3b87d4f253c0df8f1808f3705'], [8241382042, 'John Lee Hooker', 'af4168fa8b9d597e243d911d432a9736'], [4040704582, 'Etta James', '5e4919f09ad7eda29f76fd3f6079be67'], [11848846921, 'Buddy Guy', '7eb093e30b60e432feb24aab3768bf9e'], [5710699062, 'Eric Clapton', '1d4063997634c8af676b81656c7ebba5'], [8766382602, 'Joe Bonamassa', '9d850c3a35757f76fcc0b470752bf7ea']]
  },
  'classique': {
    of: 'du classique', fresh: 1500943781,
    moments: [4590825924, 9033358022, 4889001324, 1767122962, 791313621, 1673880511],
    icons: [[1650183021, 'Beethoven', 'f16a31a3fe85c5a14debb1f811be1325'], [849391501, 'Chopin', '915349b0a246cd0fac1c16f6963e43bf'], [8211720802, 'Maria Callas', 'a41cc79704751e776979752e516f5d23'], [9479736042, 'Erik Satie', '5becd90faa586214600fd1d7d6e7eab9'], [8060330702, 'Lang Lang', 'd6c3c9acff9831837def8e7c04b56f94']]
  }
};

/** Applique fn à chaque élément, PARALLEL à la fois ; un échec donne null. */
async function mapLimited(items, fn) {
  const out = new Array(items.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i]); } catch (e) { console.warn('[genre-page]', e.message); }
    }
  }));
  return out;
}

/** Deezer répond « quota dépassé » en HTTP 200 : la fenêtre est de 5 s, on attend et on réessaie. */
async function dzGet(path) {
  for (let attempt = 1; ; attempt++) {
    try { return await deezer.deezerGet(path); }
    catch (e) {
      if (attempt === 4 || !/quota/i.test(e.message)) throw e;
      await new Promise(r => setTimeout(r, 1200 * attempt));
    }
  }
}

/**
 * Photo d'un artiste, ou null. Cette adresse redirige vers l'image et ne compte pas
 * dans le quota ; sans photo, elle mène à « /artist// » (une silhouette).
 */
async function artistPhoto(id) {
  const res = await fetch(`${CONFIG.endpoints.deezer.apiBase}/artist/${id}/image?size=big`, {
    redirect: 'manual', signal: AbortSignal.timeout(3000)
  });
  const url = res.headers.get('location') || '';
  return /\/artist\/[0-9a-f]{32}\//.test(url) ? url.replace(/\/\d+x\d+-/, '/500x500-') : null;
}

/** Artistes d'une playlist, les plus présents d'abord. */
function topArtists(tracks) {
  const byId = new Map();
  for (const { artist } of tracks) {
    if (!artist?.id || !artist.name) continue;
    const a = byId.get(artist.id) || { id: String(artist.id), name: artist.name.trim(), n: 0 };
    a.n += 1;
    byId.set(artist.id, a);
  }
  return [...byId.values()].sort((a, b) => b.n - a.n);
}

async function fetchPlaylist(id) {
  const data = await dzGet(`/playlist/${id}`);
  const tracks = data?.tracks?.data || [];
  if (!data?.title || !tracks.length) return null;
  return { id: String(id), title: data.title, artists: topArtists(tracks) };
}

/** Une photo par playlist, sans montrer deux fois le même artiste sur la page. */
async function addPhotos(playlists) {
  const used = new Set();
  return mapLimited(playlists, async ({ id, title, artists }) => {
    let photo = null;
    for (let tries = 0; !photo && tries < PHOTO_TRIES; tries++) {
      const artist = artists.find(a => !used.has(a.id));
      if (!artist) break;
      used.add(artist.id); // réservé avant l'attente : les autres cartes en prennent un autre
      photo = await artistPhoto(artist.id).catch(() => null);
    }
    return { id, title, photo, artists: artists.slice(0, 5).map(a => a.name) };
  });
}

/** Albums récents d'abord ; les singles ne servent qu'à compléter une rangée trop courte. */
function pickNewAlbums(albums, now = Date.now()) {
  const recent = albums
    .filter(a => a?.release_date && now - Date.parse(a.release_date) < NEW_FOR_DAYS * 86400000)
    .filter(a => a.artist?.name && !/^various artists$/i.test(a.artist.name))
    .sort((a, b) => b.release_date.localeCompare(a.release_date));
  const full = recent.filter(a => a.record_type !== 'single');
  const list = full.length >= 4 ? full : [...full, ...recent.filter(a => a.record_type === 'single')];
  return list.slice(0, ALBUM_LIMIT).map(a => ({
    id: String(a.id), title: a.title, artist: a.artist.name, cover: a.cover_big || a.cover_medium || null
  }));
}

async function fetchNewAlbums(playlistId) {
  const data = await dzGet(`/playlist/${playlistId}/tracks?limit=100`);
  const ids = [...new Set((data?.data || []).map(t => t.album?.id).filter(Boolean))].slice(0, ALBUM_TRIES);
  return pickNewAlbums(await mapLimited(ids, id => dzGet(`/album/${id}`)));
}

async function buildPage(genre) {
  const page = PAGES[genre.id];
  const main = page.lists || genre.sources;
  const ids = [...main, ...page.moments];
  const lists = await mapLimited(ids, fetchPlaylist);
  const cards = await addPhotos(lists.filter(Boolean));
  const albums = await fetchNewAlbums(page.fresh).catch(() => []);
  const isSource = new Set(main.map(String));
  return {
    complete: lists.every(Boolean) && albums.length > 0,
    payload: {
      genre: { id: genre.id, label: genre.label, of: page.of },
      playlists: cards.filter(c => c && isSource.has(c.id)),
      albums,
      moments: cards.filter(c => c && !isSource.has(c.id)),
      icons: page.icons.map(([id, artist, hash]) => ({
        id: String(id), title: artist,
        photo: `https://cdn-images.dzcdn.net/images/artist/${hash}/500x500-000000-80-0-0.jpg`
      }))
    }
  };
}

const pending = new Map(); // deux ouvertures simultanées ne posent pas deux fois les mêmes questions
async function getGenrePage(id) {
  const genre = findGenre(id);
  if (!genre) return null;
  const cached = cache.get('search', genre.id, 'genre-page');
  if (cached) return cached;
  if (!pending.has(genre.id)) {
    pending.set(genre.id, buildPage(genre)
      .then(({ complete, payload }) => cache.set('search', genre.id, 'genre-page', payload, { ttl: complete ? PAGE_TTL_MS : PARTIAL_TTL_MS }))
      .finally(() => pending.delete(genre.id)));
  }
  return pending.get(genre.id);
}

// Sélections qui débordent de leur genre : un titre sur cinq ou plus y est d'un artiste d'un autre genre
// (relevé du 25/12/2026). Justes sur la page, elles mettraient du R&B dans une demande de rap français.
const MIXED = new Set([949523665, 3830830902, 13134487943, 12866201461, 759282441, 943229685, 10153594502, 11278829844, 12934487663, 761604441, 1370747195, 12993355223, 7576032782]);
/** Sélections de la page d'un genre, en plus de celles de sa radio : pour les demandes étroites. */
const pageSources = id => (id === 'rap' ? ['rap-fr', 'rap-us'] : [id]).flatMap(g => (PAGES[g] ? [...PAGES[g].moments, ...PAGES[g].icons.map(i => i[0])] : [])).filter(p => !MIXED.has(p));

module.exports = { PAGES, pageSources, getGenrePage, topArtists, pickNewAlbums, addPhotos };
