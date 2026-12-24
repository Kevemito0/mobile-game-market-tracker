"""Game attribute taxonomy: the single source of truth, synced to intel_taxonomy by the job.

To add an attribute, add one line here and push: the next "Game intelligence" run stores it and,
because the taxonomy version changes, classifies every game again. Never rename or reuse a key
(manual reviews refer to it); remove a line to retire a key (it becomes inactive, reviews stay).

Fields
  key        stable id (snake_case). Mechanic keys of 0007 mechanic_vocab are reused unchanged.
  dimension  genre, subgenre, mechanic, art_style, graphics, camera, controls, core_loop, session,
             monetization, players, connectivity, complexity, motivation, setting
  category   mechanic group (Combat, Progression, Economy, Puzzle, Social, Meta systems, Other)
  parent     subgenre -> genre key
  prompts    short English descriptions compared with description passages (zero-shot). The model
             is multilingual, so descriptions in other languages are compared too.
  keywords   literal phrases, any language; Latin-script phrases match whole words, case ignored.
             Keep them specific: a keyword hit is shown as evidence on its own.
  tags       store tags (Google Play, TapTap, App Store) that state the attribute: "official".
"""
from __future__ import annotations

import hashlib
import json

DIMENSIONS = {
    "genre": ("Genre", False), "subgenre": ("Subgenre", True), "mechanic": ("Mechanics", True),
    "art_style": ("Art style", True), "graphics": ("2D / 3D", False), "camera": ("Camera", True),
    "controls": ("Controls", True), "core_loop": ("Core loop", True), "session": ("Session length", False),
    "monetization": ("Monetization", True), "players": ("Players", True), "connectivity": ("Online / offline", True),
    "complexity": ("Complexity", False), "motivation": ("Player motivations", True), "setting": ("Setting / theme", True),
}

_ROWS: list[tuple] = []


def A(dimension, key, label, prompts=(), keywords=(), tags=(), parent=None, category=None):
    _ROWS.append((dimension, key, label, tuple(prompts), tuple(keywords), tuple(tags), parent, category))


# --- genres (labels equal the normalized store genres, so store genres map to them officially) ---
for k, label, p in [
    ("action", "Action", "a fast action game with real-time fighting, shooting or reflex challenges"),
    ("adventure", "Adventure", "an adventure game about exploring places, following a story and solving quests"),
    ("role_playing", "Role Playing", "a role-playing game where you level up heroes, gear and skills through quests and battles"),
    ("strategy", "Strategy", "a strategy game about planning, building armies and outsmarting opponents"),
    ("puzzle", "Puzzle", "a puzzle game with levels of logic or matching puzzles to solve"),
    ("simulation", "Simulation", "a simulation game where you manage, build or run a business, farm, city or life"),
    ("casual", "Casual", "a simple relaxing casual game for quick fun sessions"),
    ("sports", "Sports", "a sports game such as football, basketball, cricket or golf"),
    ("racing", "Racing", "a racing game where you drive cars or bikes against opponents on tracks"),
    ("board", "Board", "a digital board game such as chess, dominoes, ludo or backgammon"),
    ("card", "Card", "a card game such as solitaire, poker-style hands or collectible card battles"),
    ("casino", "Casino", "a casino game with slot machines, roulette or poker chips"),
    ("word", "Word", "a word game about spelling, finding or guessing words"),
    ("trivia", "Trivia", "a trivia quiz game where you answer knowledge questions"),
    ("music", "Music", "a music or rhythm game where you tap to the beat of songs"),
    ("family", "Family", "a game for kids and families with simple, child-friendly activities"),
    ("arcade", "Arcade", "a quick arcade game with simple controls, high scores and fast reflexes"),
    ("educational", "Educational", "an educational game for learning skills such as math, letters or languages"),
]:
    A("genre", "genre_" + k, label, [p])

# --- subgenres ---
SUB = [
    ("action", "shooter", "Shooter", "aim and shoot enemies with guns in fast firefights", ["shooter", "FPS", "TPS", "射击", "nişancı"], ["Shooter", "Tactical shooter", "Shoot", "射击"]),
    ("action", "fighting", "Fighting", "one-on-one fighting game with combos and special moves", ["fighting game", "格斗"], ["Fighting", "格斗"]),
    ("action", "platformer", "Platformer", "jump and run across platforms and avoid obstacles", ["platformer", "平台跳跃"], ["Platformer"]),
    ("action", "runner", "Endless runner", "endless runner where you run, dodge obstacles and collect coins", ["endless runner", "跑酷"], ["Runner", "跑酷"]),
    ("action", "battle_royale_sub", "Battle royale", "many players drop on a map and fight until one survives", ["battle royale", "吃鸡", "大逃杀"], []),
    ("action", "io_game", ".io game", "simple online arena game where you grow bigger by eating or defeating others", [".io"], ["IO game"]),
    ("action", "hack_and_slash", "Hack and slash", "slash through hordes of enemies with melee weapons", ["hack and slash", "hack & slash", "割草"], ["Brawler"]),
    ("action", "survivor_like", "Survivor-like", "survive waves of monsters with weapons that fire automatically", ["survivor-like", "survivors-like", "bullet heaven"], ["Bulletstorm"]),
    ("role_playing", "action_rpg", "Action RPG", "real-time action combat with character progression and loot", ["action rpg", "ARPG", "动作角色扮演"], ["Action Role-Playing", "ARPG"]),
    ("role_playing", "turn_based_rpg", "Turn-based RPG", "turn-based battles with a party of heroes and skills", ["turn-based rpg", "回合制"], ["Turn-based RPG", "回合制"]),
    ("role_playing", "mmorpg", "MMORPG", "massive online world shared with thousands of players, guilds and raids", ["MMORPG", "MMO"], ["MMORPG"]),
    ("role_playing", "idle_rpg", "Idle RPG", "heroes fight and earn rewards automatically, even when you are away", ["idle rpg", "放置"], ["Idle RPG", "放置"]),
    ("role_playing", "hero_collector_rpg", "Hero collector RPG", "collect and upgrade many heroes and build a team for battles", ["hero collector", "collect heroes"], []),
    ("role_playing", "roguelike_sub", "Roguelike / roguelite", "each run is different; when you die you start over with some upgrades", ["roguelike", "roguelite", "rogue-like", "肉鸽"], ["Roguelike"]),
    ("strategy", "moba_sub", "MOBA", "two teams of heroes fight in lanes to destroy the enemy base", ["MOBA", "5v5"], ["MOBA"]),
    ("strategy", "tower_defense_sub", "Tower defense", "place towers along a path to stop waves of enemies", ["tower defense", "tower defence", "塔防"], ["Tower defense", "塔防"]),
    ("strategy", "four_x", "4X / war strategy", "build a kingdom, gather resources, form alliances and conquer other players", ["4X", "SLG", "rise of kingdoms", "alliance war"], ["4X", "Civilization", "SLG"]),
    ("strategy", "real_time_strategy", "Real-time strategy", "command units in real time to defeat enemy armies", ["real-time strategy", "RTS", "即时战略"], []),
    ("strategy", "auto_battler_sub", "Auto-battler", "place units on a board and they fight automatically", ["auto battler", "auto-battler", "auto chess", "自走棋"], []),
    ("strategy", "card_battler", "Card battler / deck-builder", "build a deck of cards and play them to defeat opponents", ["deck-building", "deck building", "deckbuilder", "card battler", "卡牌对战"], ["Card battler"]),
    ("puzzle", "match3_sub", "Match-3", "swap candies or gems to match three of the same color", ["match-3", "match 3", "match three", "三消", "消消乐"], ["Match 3", "Match 3 adventure", "三消"]),
    ("puzzle", "merge_sub", "Merge", "combine two identical items to create a better item", ["merge", "合成"], ["Merge"]),
    ("puzzle", "sort_puzzle", "Sort puzzle", "sort colored items, liquids or balls into matching groups", ["sort puzzle", "color sort", "water sort", "ball sort"], ["Sort"]),
    ("puzzle", "block_puzzle", "Block puzzle", "place blocks on a grid to clear rows and columns", ["block puzzle", "block blast", "方块"], ["Block"]),
    ("puzzle", "tile_match", "Tile match", "match and clear identical tiles from a board", ["tile match", "triple match", "mahjong", "麻将", "连连看"], ["Pair matching", "Connect"]),
    ("puzzle", "hidden_object", "Hidden object", "find hidden objects in detailed scenes", ["hidden object", "find the difference", "spot the difference", "找不同"], ["Hidden object", "Search"]),
    ("puzzle", "physics_puzzle", "Physics puzzle", "solve puzzles with physics: draw lines, cut ropes or pull pins", ["physics puzzle", "pull the pin", "draw to save"], []),
    ("puzzle", "logic_puzzle", "Logic / number puzzle", "number and logic puzzles such as sudoku, nonograms or brain teasers", ["sudoku", "nonogram", "brain teaser", "数独"], ["Logic", "Brain teaser"]),
    ("puzzle", "jigsaw", "Jigsaw", "put jigsaw pieces together to complete a picture", ["jigsaw", "拼图"], []),
    ("puzzle", "puzzle_adventure", "Puzzle adventure", "explore rooms and solve puzzles to progress a story, such as escape rooms", ["escape room", "point-and-click", "point and click", "解谜"], ["Puzzle-adventure", "解谜"]),
    ("adventure", "interactive_story", "Interactive story", "make choices that change how the story unfolds", ["interactive story", "visual novel", "choose your story", "choices matter", "视觉小说"], ["Interactive story"]),
    ("adventure", "open_world_sub", "Open world", "explore a large open world freely", ["open world", "open-world", "开放世界"], ["开放世界"]),
    ("adventure", "survival", "Survival", "gather resources, craft tools and survive in a hostile world", ["survival", "生存"], ["Survival", "生存"]),
    ("adventure", "action_adventure", "Action adventure", "explore and fight through an adventure with action combat", ["action-adventure", "action adventure"], ["Action-adventure"]),
    ("simulation", "tycoon", "Tycoon / management", "run and expand a business, earn money and hire staff", ["tycoon", "management game", "模拟经营", "经营"], ["Management", "Tycoon", "Business & profession", "模拟经营", "经营"]),
    ("simulation", "farming", "Farming", "grow crops, raise animals and run a farm", ["farming", "farm game", "农场"], ["Farming"]),
    ("simulation", "life_sim", "Life simulation", "live a virtual life, make friends and build a home", ["life simulation", "life sim"], ["Life", "Lifestyle"]),
    ("simulation", "city_builder", "City builder", "design and grow a city with buildings and roads", ["city builder", "city-building", "城市建造"], ["City", "Construction"]),
    ("simulation", "sandbox", "Sandbox", "build anything you like in a free-form sandbox world", ["sandbox", "沙盒"], ["Sandbox", "沙盒"]),
    ("simulation", "vehicle_sim", "Vehicle simulation", "drive realistic trucks, buses, trains or planes", ["simulator", "truck simulator", "bus simulator", "flight simulator", "driving simulator"], ["Vehicles", "Driving"]),
    ("simulation", "cooking", "Cooking / time management", "cook and serve customers quickly before time runs out", ["cooking game", "restaurant game", "time management"], ["Cooking", "Time management"]),
    ("simulation", "design_renovation", "Design / renovation", "decorate and renovate houses and rooms", ["home design", "renovate", "renovation", "makeover", "interior design"], ["Renovation", "Design"]),
    ("simulation", "pet_care", "Pet / character care", "take care of a pet or character by feeding and playing with it", ["virtual pet", "pet care"], ["Pet", "Care"]),
    ("casual", "hypercasual", "Hypercasual", "instant one-touch game with very short levels", ["hyper casual", "hypercasual", "hyper-casual"], ["Hypercasual"]),
    ("casual", "dress_up", "Dress-up / fashion", "choose outfits, makeup and hairstyles for characters", ["dress up", "dress-up", "makeover", "fashion", "换装"], []),
    ("casual", "party_minigames", "Party / minigames", "a collection of quick minigames to play with friends", ["minigames", "mini-games", "party game"], ["Party", "Minigames"]),
    ("card", "solitaire", "Solitaire", "classic solitaire card games like klondike, spider or freecell", ["solitaire", "klondike", "freecell", "spider solitaire", "纸牌"], []),
    ("casino", "slots", "Slots", "spin slot machines to win coins and jackpots", ["slots", "slot machine", "jackpot", "老虎机"], ["Slots"]),
    ("casino", "poker", "Poker", "play poker hands such as Texas hold'em against other players", ["poker", "texas hold", "德州扑克"], []),
    ("board", "chess", "Chess", "play chess against the computer or other players", ["chess", "象棋", "国际象棋"], ["Chess"]),
    ("board", "classic_board", "Classic board games", "classic board games like ludo, dominoes, backgammon or checkers", ["ludo", "domino", "backgammon", "checkers", "okey", "tavla"], ["Board games"]),
    ("sports", "soccer", "Football (soccer)", "play or manage football (soccer) teams", ["soccer", "football", "futbol", "足球"], ["Soccer"]),
    ("sports", "basketball", "Basketball", "basketball matches and shooting hoops", ["basketball", "NBA", "篮球"], []),
    ("sports", "cricket", "Cricket", "cricket matches with batting and bowling", ["cricket"], ["Cricket"]),
    ("sports", "sports_manager", "Sports manager", "manage a sports club: transfers, tactics and training", ["football manager", "manager game", "manage your team", "manage your club"], ["Coaching"]),
    ("racing", "car_racing", "Car racing", "race cars on tracks or streets", ["car racing", "drift", "赛车"], ["Car"]),
    ("racing", "moto_racing", "Motorbike racing", "race motorbikes", ["motorbike", "motorcycle", "moto race"], ["Motorcycle"]),
    ("music", "rhythm_game", "Rhythm", "tap notes in time with the music", ["rhythm game", "音游", "节奏"], ["音游"]),
    ("trivia", "quiz", "Quiz", "answer multiple choice questions to test your knowledge", ["quiz", "trivia"], []),
    ("word", "word_search", "Word search / crossword", "find words in grids or solve crosswords", ["word search", "crossword", "word connect", "anagram", "kelime"], []),
]
for parent, k, label, p, kw, tg in SUB:
    A("subgenre", k, label, [p], kw, tg, parent="genre_" + parent)

# --- mechanics, grouped ---
MECH = {
    "Combat": [
        ("realtime_combat", "Real-time combat", "fight enemies in real time with attacks and dodges", ["real-time combat", "real time combat", "实时战斗"], ["Battling"]),
        ("turn_based_combat", "Turn-based combat", "battles where you and enemies take turns", ["turn-based", "turn based", "回合制"], ["Turn-based RPG", "回合制"]),
        ("auto_battler", "Auto-battle", "battles play out automatically based on your team and upgrades", ["auto battle", "auto-battle", "auto battler", "自动战斗"], []),
        ("shooting", "Shooting / aiming", "aim and shoot with guns or projectiles", ["shoot", "sniper", "gunfight", "射击"], ["Shooter", "Gun", "Weapons"]),
        ("melee_combos", "Melee combos", "close-range combat with swords and combo attacks", ["melee", "hack and slash", "sword fighting"], []),
        ("tower_defense", "Tower defense", "build towers or defenses to stop waves of enemies", ["tower defense", "tower defence", "塔防"], ["Tower defense"]),
        ("boss_battles", "Boss battles / raids", "team up or fight alone against powerful bosses and raids", ["boss battle", "boss fight", "raid", "副本"], []),
        ("pvp_realtime", "Real-time PvP", "fight other players live in real-time matches", ["PvP", "real-time pvp", "1v1", "3v3", "5v5", "对战"], ["Competitive multiplayer"]),
        ("async_pvp", "Asynchronous PvP", "attack other players' bases or teams while they are offline", ["arena", "attack other players", "raid other players"], []),
        ("survival_waves", "Survival waves", "hold out against growing waves of enemies for as long as you can", ["waves of enemies", "waves of monsters", "waves of zombies", "endless waves", "enemy waves", "wave after wave", "hordes of enemies", "hordes of monsters", "hordes of zombies"], []),
        ("extraction", "Extraction (loot and get out)", "enter a dangerous map, collect loot and escape alive, or lose everything you carried", ["extraction shooter", "loot and extract", "extraction point", "extract alive", "escape with your loot", "escape with the loot", "撤离", "搜打撤"], []),
        ("battle_royale", "Battle royale", "last player or team standing on a shrinking map", ["battle royale", "吃鸡"], []),
        ("moba", "MOBA lanes", "team-based hero battles in lanes", ["MOBA", "5v5"], ["MOBA"]),
    ],
    "Progression": [
        ("leveling", "Leveling up", "earn experience to level up characters", ["level up", "level-up", "experience points", "升级"], []),
        ("skill_tree", "Skill tree / talents", "unlock new skills and talents through a skill tree", ["skill tree", "talent tree", "talents", "技能树"], []),
        ("gear_upgrade", "Gear and equipment upgrades", "collect weapons, armor and equipment and upgrade them", ["equipment", "gear", "upgrade your weapons", "装备"], []),
        ("collection", "Character / card collection", "collect many characters, cards or creatures", ["collect heroes", "collect characters", "collect cards", "collectible", "收集"], []),
        ("idle", "Idle / offline progress", "progress and earn rewards automatically, even while offline", ["idle", "offline earnings", "afk", "放置", "挂机"], ["Idle RPG"]),
        ("prestige", "Prestige / rebirth", "reset progress to gain permanent bonuses", ["prestige", "rebirth", "ascend", "转生"], []),
        ("level_stages", "Level-based stages", "hundreds of handcrafted levels to beat one after another", ["hundreds of levels", "thousands of levels", "new levels", "关卡"], []),
        ("base_building", "Base / kingdom building", "build and upgrade a base, town or kingdom", ["build your base", "base building", "build your kingdom", "build your empire", "建造"], ["4X"]),
        ("crafting", "Crafting", "gather materials and craft items", ["craft", "crafting", "制作", "打造"], ["Crafting"]),
        ("roguelike", "Roguelike runs", "randomized runs with permanent death and meta upgrades", ["roguelike", "roguelite", "肉鸽"], ["Roguelike"]),
        ("skill_combinations", "Skill combinations", "choose random skills during a run and combine them into powerful builds", ["skill combinations", "combine skills", "combination of skills", "random skills", "skill synergies", "roguelike skills"], []),
        ("incremental_upgrades", "Incremental upgrades", "spend what you earn on many small upgrades so that income or damage keeps growing", ["incremental", "clicker", "tap to earn", "upgrade your income", "increase your income", "increase your earnings", "点击升级"], ["Incremental", "Clicker"]),
        ("unlockables", "Unlockable content", "unlock new characters, worlds, modes or skins as you play", ["unlock new", "unlock more"], []),
    ],
    "Economy": [
        ("gacha", "Gacha / random draws", "summon random heroes or items with premium currency draws", ["gacha", "summon", "抽卡", "扭蛋", "loot box"], []),
        ("shop_iap", "In-game shop", "buy items, currency or bundles in an in-game shop", ["in-game shop", "in-app purchase", "bundles", "商城"], []),
        ("energy_system", "Energy / lives", "actions cost energy or lives that refill over time", ["energy refills", "lives refill", "stamina", "体力"], []),
        ("battle_pass", "Battle pass / season pass", "a season pass with free and premium reward tracks", ["battle pass", "season pass", "通行证"], []),
        ("daily_rewards", "Daily rewards / login bonuses", "come back every day for login rewards and daily tasks", ["daily reward", "daily bonus", "login reward", "每日"], []),
        ("trading_market", "Trading / marketplace", "trade items with other players in a market", ["trading", "marketplace", "auction house", "trade with other players", "交易"], []),
        ("resource_management", "Resource management / production", "gather and spend resources and run production chains", ["manage resources", "resource management", "gather resources", "production chain", "资源"], []),
        ("rewarded_ads", "Ads for rewards", "watch ads to get rewards", ["watch ads", "rewarded video", "watch a video"], []),
        ("vip_subscription", "VIP / subscription", "a paid VIP membership or subscription with perks", ["VIP", "subscription", "monthly card", "月卡"], []),
    ],
    "Puzzle": [
        ("match3", "Match-3", "swap pieces to match three in a row", ["match-3", "match 3", "match three", "三消"], ["Match 3", "Match 3 adventure"]),
        ("merge", "Merge", "combine identical items into better ones", ["merge", "合成"], ["Merge"]),
        ("sorting", "Sorting", "sort items by color or type", ["sorting", "sort the"], ["Sort"]),
        ("tile_matching", "Tile matching", "find and clear matching tiles", ["tile match", "mahjong", "triple match", "连连看"], ["Pair matching"]),
        ("physics_puzzles", "Physics puzzles", "puzzles solved with physics, drawing or cutting", ["physics", "ragdoll"], []),
        ("logic_puzzles", "Logic / number puzzles", "logic and number puzzles", ["sudoku", "logic puzzle", "brain teaser"], ["Logic", "Brain teaser"]),
        ("hidden_objects", "Hidden objects / spot the difference", "search scenes for hidden objects or differences", ["hidden object", "spot the difference", "find the difference"], ["Hidden object"]),
        ("word", "Word puzzles", "find, spell or guess words", ["word puzzle", "word game", "crossword", "anagram", "find words", "spell words"], ["Word"]),
        ("block_placement", "Block placement", "place blocks on a grid to clear lines", ["block puzzle", "tetris"], ["Block"]),
        ("stacking", "Stacking", "stack objects on top of each other to build a tower as high as possible", ["stacking game", "stack blocks", "stack the blocks", "stack them", "tower stack", "build the tallest tower", "叠叠乐"], ["Stacking"]),
        ("drawing", "Drawing lines", "draw lines or shapes with your finger to solve the level", ["draw a line", "draw lines", "draw one line", "draw to save", "draw the line", "draw the missing", "drawing puzzle", "one line puzzle", "画线", "一笔画"], []),
        ("spatial_packing", "Spatial packing", "fit items of different shapes into a limited space such as a backpack or a box", ["fit everything", "pack the", "packing puzzle", "packing game", "organize your backpack", "inventory management", "fit all the", "tetris-like inventory", "背包整理", "整理背包"], []),
        ("escape_room", "Escape room", "solve clues to escape locked rooms", ["escape room", "escape the room", "密室"], []),
    ],
    "Social": [
        ("guilds", "Guilds / clans / alliances", "join a guild, clan or alliance with other players", ["guild", "clan", "alliance", "公会", "联盟"], []),
        ("coop", "Co-op", "team up with friends to play together", ["co-op", "coop", "cooperative", "team up", "合作"], ["Cooperative multiplayer"]),
        ("social_deduction", "Social deduction", "talk, bluff and vote to find out who the hidden impostor or werewolf is", ["impostor", "imposter", "social deduction", "werewolf game", "who is the spy", "find the spy", "hidden role", "狼人杀", "谁是卧底", "剧本杀"], []),
        ("chat", "Chat", "chat with other players", ["chat with", "voice chat", "聊天"], []),
        ("leaderboards", "Leaderboards / rankings", "compete on leaderboards and rankings", ["leaderboard", "ranking", "排行榜"], ["Competitive"]),
        ("friends", "Friends / social features", "add friends, send gifts and visit them", ["play with friends", "invite your friends", "send gifts", "好友"], []),
        ("guild_wars", "Alliance or guild wars", "large battles between guilds or alliances", ["guild war", "alliance war", "clan war", "server war", "国战"], []),
    ],
    "Meta systems": [
        ("live_events", "Live events", "limited-time events and new content updates", ["limited-time event", "special events", "seasonal events", "live events", "活动"], []),
        ("seasons", "Seasons", "content and rankings organized in seasons", ["season", "seasons", "赛季"], []),
        ("quests_missions", "Quests and missions", "complete quests and missions for rewards", ["quest", "quests", "mission", "missions", "任务"], []),
        ("achievements", "Achievements", "earn achievements and badges", ["achievement", "achievements", "成就"], []),
        ("customization", "Customization / cosmetics", "customize characters with skins, outfits and cosmetics", ["customize", "customise", "skins", "outfits", "costume", "皮肤", "时装"], []),
        ("home_decoration", "Home / town decoration", "decorate a home, garden or town", ["decorate", "decoration", "装饰"], ["Design", "Renovation"]),
        ("narrative_choice", "Story and choices", "a story with choices that change the outcome", ["storyline", "story-driven", "choices", "剧情"], ["Interactive story"]),
        ("pets_companions", "Pets / companions", "collect and raise pets or companions", ["pet", "pets", "companion", "宠物"], ["Pet", "Animals"]),
        ("collection_album", "Collection albums", "complete collections or sticker albums", ["sticker album", "card album", "图鉴"], []),
    ],
    "Other": [
        ("open_world", "Open world exploration", "explore a big open world", ["open world", "open-world", "开放世界"], ["开放世界"]),
        ("sandbox_building", "Free building", "build freely with blocks or parts", ["sandbox", "build anything"], ["Sandbox"]),
        ("survival_needs", "Survival needs", "manage hunger, health and shelter to survive", ["survive", "survival"], ["Survival"]),
        ("driving", "Driving / vehicles", "drive cars, trucks or other vehicles", ["driving", "drive cars", "vehicles", "驾驶"], ["Vehicles", "Driving", "Car"]),
        ("rhythm", "Rhythm / timing", "tap in time to music", ["rhythm", "beat of the music", "节奏"], ["音游"]),
        ("farming_mech", "Farming / crops", "plant, grow and harvest crops", ["harvest", "crops", "farm", "种田"], ["Farming"]),
        ("fishing", "Fishing", "cast a fishing line, catch fish and collect different species", ["fishing", "catch fish", "fishing rod", "钓鱼", "捕鱼"], ["Fishing"]),
        ("cooking_mech", "Cooking / serving", "cook food and serve customers", ["cooking", "recipes", "restaurant"], ["Cooking", "Food"]),
        ("dress_up_mech", "Dress-up / styling", "choose outfits, hair and makeup", ["dress up", "makeup", "hairstyle", "outfit"], []),
        ("simulation_tycoon", "Business management", "run a business and grow profits", ["tycoon", "manage your", "profit", "经营"], ["Management", "Tycoon"]),
        ("hypercasual_tap", "One-tap action", "simple one-tap controls", ["one tap", "one-tap", "tap to", "one finger"], ["Hypercasual"]),
        ("deck_building", "Deck building", "build and improve a deck of cards", ["deck-building", "deck building", "build your deck", "卡组"], ["Card battler"]),
        ("dice_board", "Dice / board movement", "roll dice and move across a board", ["roll the dice", "骰子"], []),
        ("social_casino", "Casino-style mechanics", "slot machines, spins and jackpots with virtual coins", ["slots", "jackpot", "casino"], ["Slots", "Casino"]),
        ("location_ar", "Location-based / AR", "play in the real world with GPS or augmented reality", ["augmented reality", "GPS", "location-based"], []),
        ("educational", "Learning / educational", "learn skills such as math, letters or languages", ["educational", "learn to", "教育"], ["Educational"]),
    ],
}
for cat, rows in MECH.items():
    for k, label, p, kw, tg in rows:
        A("mechanic", k, label, [p], kw, tg, category=cat)

# --- presentation, play and business attributes ---
OTHER = [
    ("art_style", "pixel_art", "Pixel art", "retro pixel art graphics", ["pixel art", "pixel", "8-bit", "16-bit", "像素"], ["Pixelated", "像素"]),
    ("art_style", "anime", "Anime", "anime or manga style characters", ["anime", "manga", "二次元"], ["Anime", "二次元", "Isekai"]),
    ("art_style", "cartoon", "Cartoon", "colorful cartoon graphics", ["cartoon", "卡通"], ["Cartoon", "Cute"]),
    ("art_style", "realistic", "Realistic", "realistic, life-like high-quality graphics", ["realistic", "photorealistic", "console-quality", "高画质"], ["Realistic", "Stylized-realistic", "高画质"]),
    ("art_style", "stylized", "Stylized", "stylized graphics with a distinctive art direction", ["stylized", "hand-drawn", "hand drawn"], ["Stylized"]),
    ("art_style", "low_poly", "Low poly", "simple low-poly 3D shapes", ["low poly", "low-poly", "低多边形"], ["Low poly", "低多边形"]),
    ("art_style", "minimal_abstract", "Minimal / abstract", "minimal abstract shapes and clean visuals", ["minimalist", "minimal"], ["Abstract"]),
    ("graphics", "graphics_2d", "2D", "two-dimensional 2D graphics", ["2D"], []),
    ("graphics", "graphics_3d", "3D", "three-dimensional 3D graphics", ["3D"], []),
    ("camera", "top_down", "Top-down", "viewed from above, top-down camera", ["top-down", "top down", "俯视"], []),
    ("camera", "side_view", "Side view", "side-scrolling view", ["side-scrolling", "side scrolling", "side-scroller", "横版"], ["Platformer"]),
    ("camera", "isometric", "Isometric", "isometric angled view from above", ["isometric", "等距"], []),
    ("camera", "first_person", "First person", "first-person view through the character's eyes", ["first-person", "first person", "FPS", "第一人称"], []),
    ("camera", "third_person", "Third person", "third-person camera behind the character", ["third-person", "third person", "TPS", "第三人称"], []),
    ("controls", "one_touch", "One-touch / tap", "play with simple taps using one finger", ["one tap", "one-tap", "tap to", "one finger", "one-touch"], ["Hypercasual"]),
    ("controls", "swipe", "Swipe", "swipe to move or play", ["swipe"], []),
    ("controls", "drag_drop", "Drag and drop", "drag and drop items", ["drag and drop", "drag to"], []),
    ("controls", "virtual_joystick", "Virtual joystick", "move with an on-screen joystick", ["joystick", "virtual stick"], []),
    ("controls", "tilt", "Tilt", "tilt your device to steer", ["tilt", "gyroscope"], []),
    ("controls", "controller_support", "Controller support", "supports game controllers or gamepads", ["controller support", "gamepad", "手柄"], []),
    ("core_loop", "loop_collect_upgrade_battle", "Collect, upgrade, battle", "collect heroes, upgrade them and send them into battles", [], []),
    ("core_loop", "loop_build_produce_expand", "Build, produce, expand", "build structures, produce resources and expand your territory", [], []),
    ("core_loop", "loop_solve_progress_decorate", "Solve levels, earn, decorate", "beat puzzle levels to earn stars and spend them on decorating or story", [], []),
    ("core_loop", "loop_run_die_upgrade", "Run, die, upgrade", "play a run, fail, buy permanent upgrades and try again", [], []),
    ("core_loop", "loop_explore_quest_loot", "Explore, quest, loot", "explore the world, complete quests and get better loot", [], []),
    ("core_loop", "loop_match_compete_rank", "Play matches, rank up", "play short competitive matches and climb the ranks", [], []),
    ("core_loop", "loop_serve_earn_upgrade", "Serve, earn, upgrade", "serve customers or run a shop, earn money and upgrade the business", [], []),
    ("core_loop", "loop_race_win_upgrade", "Race, win, upgrade", "race against opponents, win money and upgrade your vehicle", [], []),
    ("core_loop", "loop_merge_order_unlock", "Merge, fulfil, unlock", "merge items to fulfil orders and unlock new areas", [], []),
    ("core_loop", "loop_idle_earn_reinvest", "Earn idle, reinvest", "earn money automatically while away and reinvest it to earn faster", [], []),
    ("core_loop", "loop_gather_craft_survive", "Gather, craft, survive", "gather resources, craft tools and shelter and survive another day", [], []),
    ("core_loop", "loop_bet_spin_win", "Bet, spin, win", "bet virtual coins, spin and win more coins to unlock new machines", [], []),
    ("session", "short_sessions", "Short sessions", "quick sessions of a few minutes, play anytime", ["quick sessions", "a few minutes", "bite-sized", "short sessions", "quick games"], ["Parties rapides"]),
    ("session", "long_sessions", "Long sessions", "deep games meant for long play sessions", ["hours of gameplay", "hours of fun"], []),
    ("monetization", "free_to_play", "Free to play", "free to play game", ["free to play", "free-to-play", "免费"], []),
    ("monetization", "premium", "Premium (paid)", "a paid game you buy once", ["premium", "no in-app purchases", "买断"], ["买断制"]),
    ("monetization", "iap", "In-app purchases", "offers in-app purchases", ["in-app purchase", "in-app purchases", "内购"], []),
    ("monetization", "ads", "Ads", "contains advertisements", ["contains ads", "ad-supported", "remove ads", "no ads"], []),
    ("monetization", "subscription", "Subscription", "has a subscription", ["subscription", "subscribe", "auto-renew"], []),
    ("players", "single_player", "Single player", "a single-player game", ["single player", "single-player", "单机"], ["Single player", "单机"]),
    ("players", "multiplayer", "Multiplayer", "play with other people online", ["multiplayer", "online players", "多人"], ["Multiplayer", "多人联机"]),
    ("players", "pvp", "PvP", "compete against other players", ["PvP", "对战"], ["Competitive multiplayer", "Competitive"]),
    ("players", "coop_players", "Co-op", "cooperate with other players", ["co-op", "coop", "cooperative"], ["Cooperative multiplayer"]),
    ("players", "mmo", "Massively multiplayer", "thousands of players in a shared world", ["MMO", "MMORPG"], ["MMORPG"]),
    ("connectivity", "offline", "Offline play", "can be played offline without internet", ["offline", "no internet", "no wifi", "no wi-fi", "离线"], ["Offline"]),
    ("connectivity", "online_required", "Online required", "requires an internet connection", ["internet connection required", "requires an internet", "online connection"], []),
    ("complexity", "simple", "Simple", "very easy to learn and play, simple rules", ["easy to play", "easy to learn", "simple controls"], ["Hypercasual"]),
    ("complexity", "midcore", "Midcore", "easy to start with deeper systems to master", ["easy to learn, hard to master"], []),
    ("complexity", "hardcore", "Hardcore", "deep, demanding game with complex systems and strategy", ["hardcore", "硬核"], ["Intense"]),
    ("motivation", "competition", "Competition", "beat other players and climb the leaderboards", ["compete", "competitive", "leaderboard"], ["Competitive"]),
    ("motivation", "completion", "Collecting and completing", "collect everything and complete every set", ["collect them all", "complete your collection"], []),
    ("motivation", "mastery", "Mastery and challenge", "challenging gameplay that rewards skill", ["challenge", "challenging", "master"], []),
    ("motivation", "social", "Social", "play and chat with friends", ["play with friends", "social", "community"], []),
    ("motivation", "story_fantasy", "Story and fantasy", "an immersive story and fantasy world", ["storyline", "epic story", "fantasy world"], ["Immersive"]),
    ("motivation", "relaxation", "Relaxation", "a relaxing, calm and stress-free experience", ["relaxing", "relax", "calm", "stress-free", "zen", "治愈"], ["Light-hearted", "Peaceful"]),
    ("motivation", "creativity", "Creativity and design", "design, decorate and create your own things", ["create your own", "design your", "build anything", "decorate"], ["Design"]),
    ("motivation", "power", "Power and progression", "get stronger and become the most powerful", ["become the strongest", "most powerful", "power up"], []),
    ("motivation", "discovery", "Discovery and exploration", "explore and discover new places and secrets", ["explore", "discover", "secrets"], []),
    ("motivation", "excitement", "Excitement and action", "thrilling non-stop action", ["thrilling", "action-packed", "adrenaline", "non-stop"], ["Intense"]),
    ("setting", "fantasy", "Fantasy", "a fantasy world of magic, dragons and heroes", ["fantasy", "dragons", "奇幻", "魔法"], ["Fantasy", "Medieval fantasy", "Eastern fantasy"]),
    ("setting", "sci_fi", "Science fiction", "a science fiction world with space and futuristic technology", ["sci-fi", "science fiction", "galaxy", "科幻"], ["Science fiction", "Sci-fi fantasy", "Space"]),
    ("setting", "military", "Military / war", "a military setting with soldiers, tanks and war", ["military", "army", "soldiers", "tanks"], ["Military", "Army"]),
    ("setting", "zombie_apocalypse", "Zombie / apocalypse", "a post-apocalyptic world with zombies", ["zombie", "zombies", "apocalypse", "末日", "丧尸"], ["Zombie", "Apocalyptic"]),
    ("setting", "historical", "Historical", "a historical setting such as ancient empires or medieval times", ["historical", "ancient", "medieval", "empire", "三国"], ["Historical", "Medieval fantasy"]),
    ("setting", "wuxia_xianxia", "Wuxia / xianxia", "Chinese martial arts or cultivation fantasy", ["wuxia", "xianxia", "cultivation", "武侠", "修仙"], ["武侠", "修仙"]),
    ("setting", "modern_city", "Modern / city", "a modern-day city setting", ["modern city", "city life"], ["Modern", "City", "Crime"]),
    ("setting", "animals", "Animals", "animals and cute creatures", ["animals", "cats", "dogs"], ["Animals", "Cat"]),
]
for dim, k, label, p, kw, tg in OTHER:
    A(dim, k, label, [p] if p else [], kw, tg)


DOC_FIELDS = {"role", "examples_yes", "examples_no", "synonyms", "evidence_rule"}


def attributes() -> list[dict]:
    from .keywords_i18n import extra
    from .taxonomy_docs import doc
    out = []
    for dim, key, label, prompts, keywords, tags, parent, cat in _ROWS:
        words = list(dict.fromkeys([*keywords, *extra(key)]))
        out.append({**doc(dim, key, words), "key": key, "dimension": dim, "category": cat, "parent": parent, "label": label,
                    "description": prompts[0] if prompts else None, "prompts": list(prompts),
                    "keywords": words, "official_tags": list(tags), "multi": DIMENSIONS[dim][1]})
    return out


def version() -> str:
    """Changes whenever an attribute, prompt or keyword changes: games are then classified again.
    Explanations (taxonomy_docs) are left out: they are for readers."""
    return hashlib.sha256(json.dumps([{k: v for k, v in a.items() if k not in DOC_FIELDS} for a in attributes()], sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:10]
