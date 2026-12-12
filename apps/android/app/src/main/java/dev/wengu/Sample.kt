package dev.wengu

fun sample(now: Long): Library {
    val day = studyDay(now)
    val decks = listOf("日语基础", "英语词汇", "中国古诗词", "艺术史").mapIndexed { i, name -> Deck(i + 1, name) }
    val cards = listOf(
        Card(1, 1, "犬", "いぬ  ·  狗", "庭に犬がいます。\n院子里有一只狗。", Phase.Review),
        Card(2, 1, "木漏れ日", "こもれび  ·  树叶间洒下的阳光", "木漏れ日の中を歩く。\n走在树影斑驳的小路上。", Phase.Review),
        Card(3, 1, "手紙", "てがみ  ·  信", "友達に手紙を書く。", Phase.Learning),
        Card(4, 1, "夕焼け", "ゆうやけ  ·  晚霞", "夕焼けがきれいですね。"),
        Card(5, 1, "本棚", "ほんだな  ·  书架", "本棚に本を戻す。"),
        Card(6, 1, "喫茶店", "きっさてん  ·  咖啡馆", "駅前の喫茶店で会いましょう。"),
        Card(7, 1, "海辺", "うみべ  ·  海边", "海辺を散歩する。"),
        Card(8, 1, "栞", "しおり  ·  书签", "本に栞を挟む。"),
        Card(9, 1, "花火", "はなび  ·  烟花", "夏の夜に花火を見る。", Phase.Review, day.plusDays(1).startMs()),
        Card(10, 2, "serendipity", "名词  ·  意外发现美好事物的运气", "We found this bookshop by pure serendipity.", Phase.Review),
        Card(11, 2, "ephemeral", "形容词  ·  短暂的，转瞬即逝的", "The beauty of a sunset is ephemeral.", Phase.Review),
        Card(12, 2, "resilient", "形容词  ·  能迅速恢复的，有韧性的", "The garden proved remarkably resilient.", Phase.Learning),
        Card(13, 2, "subtle", "形容词  ·  微妙的，不易察觉的", "There is a subtle difference in tone."),
        Card(14, 2, "wander", "动词  ·  漫步，闲逛", "We wandered through the old town."),
        Card(15, 2, "tranquil", "形容词  ·  宁静的", "The lake was tranquil at dawn."),
        Card(16, 2, "dwell", "动词  ·  居住，停留", "Don't dwell on the past.", Phase.Review, day.plusDays(1).startMs()),
        Card(17, 3, "行到水穷处，", "坐看云起时。", "王维《终南别业》", Phase.Review),
        Card(18, 3, "江流天地外，", "山色有无中。", "王维《汉江临泛》"),
        Card(19, 3, "星垂平野阔，", "月涌大江流。", "杜甫《旅夜书怀》"),
        Card(20, 3, "落木千山天远大，", "澄江一道月分明。", "黄庭坚《登快阁》"),
        Card(21, 3, "山光悦鸟性，", "潭影空人心。", "常建《题破山寺后禅院》", Phase.Review, day.plusDays(1).startMs()),
        Card(22, 4, "《千里江山图》的作者是谁？", "王希孟", "北宋青绿山水画，绢本设色。", Phase.Review),
        Card(23, 4, "印象派的名称源自哪幅作品？", "莫奈《日出·印象》", "1874 年在巴黎展出。"),
        Card(24, 4, "《富春山居图》的作者是谁？", "黄公望", "元代山水画家，元四家之一。"),
    )
    val studied = cards.filter { it.phase != Phase.New }
    val history = (195 downTo 1).flatMap { offset ->
        val start = day.minusDays(offset.toLong()).startMs()
        val count = ((offset * 7919 + offset * offset * 17) % 293) % 12
        studied.take(count).mapIndexed { index, card ->
            val grade = when ((offset * 7 + index * 13) % 22) {
                0, 1 -> Grade.Again
                in 2..5 -> Grade.Hard
                in 6..8 -> Grade.Easy
                else -> Grade.Good
            }
            Review(start + 18_000_000L + index * 12_000L, card.id, grade, true, 8500)
        }
    }
    return Library(decks, cards, history)
}
