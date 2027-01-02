// Ustawienia edytowalne w panelu (zakładka „Ustawienia”).
import { db } from './db.js';

export const DEFAULT_SETTINGS = {
  interval_minutes: '5',
  page_rules: `- Publikujemy lokalne sprawy Koszalina i okolic: pytania, prośby o polecenie, zgubione/znalezione, zwierzęta, ostrzeżenia, „spotted”, podziękowania, skargi na sprawy publiczne.
- NIE publikujemy bezpłatnie: reklam firm i usług, promocji wydarzeń biletowanych, zbiórek bez wiarygodnego źródła.
- Prywatne ogłoszenia drobne (sprzedam/kupię/oddam rzecz, oferty sprzedaży i wynajmu mieszkań) odsyłamy na naszą grupę.
- Prywatnych ogłoszeń o adopcji/oddaniu/sprzedaży zwierząt nie publikujemy (ryzyko blokady strony przez Facebooka).
- NIE publikujemy pytań ani próśb o leki: zdobycie, zamienniki, dawkowanie, „kto ma / odsprzeda”, recepty, suplementy na choroby (ryzyko łamania standardów Facebooka i prawa farmaceutycznego).
- NIE publikujemy pytań o adopcję zwierząt („szukam psa/kota do adopcji”, „kto odda”, „gdzie adoptować”) – tak samo jak ogłoszeń o oddaniu czy sprzedaży zwierząt.
- WYJĄTEK od zasady o grupie: krótkie, jednorazowe prośby o pomoc fizyczną – ktoś szuka ludzi do przeprowadzki, przeniesienia, wniesienia lub zniesienia czegoś (mebli, lady, pralki itp.) na konkretny dzień – PUBLIKUJEMY na stronie (werdykt publish, kategoria pomoc_dorazna), NIE odsyłamy na grupę. Ludzie potrzebują tej pomocy szybko. Warunek: brak negatywnego podtekstu, zagrożeń i rzeczy zakazanych (np. przenoszenie czegoś podejrzanego, nielegalna praca), brak reklamy firmy przeprowadzkowej.
- Pytania o weterynarza („szukam weterynarza na dziś”, „czy jest otwarty jakiś weterynarz”, „o której przyjmuje weterynarz X”, polecenie dobrego weterynarza) PUBLIKUJEMY na stronie jako pilną pomoc (werdykt publish, kategoria pomoc_dorazna) – szybka odpowiedź społeczności może uratować zwierzę. To NIE jest post o adopcji ani o lekach. Warunek: bez negatywnych opinii, skarg czy oskarżeń wobec weterynarza (takie idą do ręcznej oceny).
- Osoby SZUKAJĄCE korepetycji (matematyka, języki, fizyka, chemia, przygotowanie do matury/egzaminu ósmoklasisty, pomoc w nauce szkolnej i studiach) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę. To nie jest reklama. Uwaga: OFERTA korepetytora („udzielę korepetycji”, cennik, reklama szkoły językowej) to nadal treść komercyjna.
- Znalezione/zgubione karty płatnicze, dokumenty, portfele (bez zdjęcia): PEŁNE imię + skrócone lub ocenzurowane nazwisko (np. „Michał Dz.”, „Anna K.”, „Jan Kow***”) jest OK – publikujemy (werdykt publish). Nie wolno: pełnego imienia i pełnego nazwiska razem, numeru karty/dokumentu, PESEL, adresu.
- Prośby o polecenie doradcy kredytowego, kancelarii lub prawnika (np. sprawy WIBOR, frankowicze, kredyt hipoteczny, upadłość, spadek, rozwód) – PUBLIKUJEMY (werdykt publish, kategoria pytanie_polecenie). To zwykłe pytanie, nie temat kontrowersyjny. Warunek: grzecznie, bez oszczerstw i oskarżeń („bank mnie oszukał”, „złodzieje z banku X”) – takie idą do ręcznej oceny. Oferta kancelarii/doradcy to nadal reklama.
- Szukanie towarzystwa do wspólnego wyjścia (impreza, potańcówka, koncert, spacer, sport, planszówki) – PUBLIKUJEMY (werdykt publish, kategoria szukanie_towarzystwa). Warunek: niewinnie i kulturalnie – bez wulgaryzmów, nachalności, podtekstów seksualnych, szukania partnera/randki, narkotyków, zapraszania do prywatnego mieszkania i bez reklamy klubu czy wydarzenia.
- Szukanie lokalu do kupienia lub wynajęcia pod działalność (np. „szukam lokalu pod salon beauty, ok. 40–50 m²”, „szukam lokalu pod gabinet/warsztat/biuro”) – PUBLIKUJEMY normalnie na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę. To prośba mieszkańca o pomoc, a nie reklama. Warunek: działalność nie jest gorsząca ani zakazana (np. sex shop, agencja towarzyska, dopalacze, hazard, sklep z alkoholem nocą) i wpis nie jest ofertą biura nieruchomości ani reklamą firmy. Ogłoszenia „wynajmę/sprzedam swój lokal” to nadal ogłoszenie drobne na grupę.
- Osoba prywatna SZUKAJĄCA mieszkania lub pokoju do wynajęcia na własne potrzeby (np. „szukam kawalerki do wynajęcia”, „szukam mieszkania 2-pokojowego od stycznia”, „para szuka mieszkania”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę; automat może to puścić sam. Warunek: brak podejrzanych lub złych treści (np. „tylko dla…” z dyskryminacją, podteksty seksualne, mieszkanie „na godziny”, prośby o przelew/zaliczkę, linki, ukryta reklama). NIE dotyczy: ofert „wynajmę/sprzedam mieszkanie” oraz pośredników i biur nieruchomości – to nadal grupa lub reklama.
- SZUKANIE TRANSPORTU przez osobę prywatną: podwózka, przejazd, przewiezienie siebie, zwierzęcia lub rzeczy (np. „poszukuję osoby, która zawiezie mnie i dwa pieski 30 km od Koszalina i z powrotem w poniedziałek rano, wynagrodzenie do uzgodnienia”, „czy ktoś jedzie jutro do Gdańska i zabierze jedną osobę?”, „kto przewiezie kanapę?”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pomoc_dorazna), NIE odsyłamy na grupę; automat może to puścić sam. Zapłata za przejazd i zwierzę jako pasażer nie przeszkadzają. NIE dotyczy: osób OFERUJĄCYCH przejazd lub wolne miejsca w aucie (grupa) oraz firm przewozowych, taksówek i przeprowadzek (reklama). Gdy z treści wynika oddanie, sprzedaż lub adopcja zwierzęcia – obowiązują zasady o zwierzętach.
- SZUKANIE NIERUCHOMOŚCI przez osobę prywatną – do KUPIENIA lub wynajęcia: dom, mieszkanie, pokój, działka, garaż, miejsce postojowe, lokal (np. „poszukuję domu do zakupu w Koszalinie lub okolicy, może być do remontu, budżet do 600 000 zł”, „kupię mieszkanie 3-pokojowe”, „szukam garażu do wynajęcia”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę; automat może to puścić sam. Podany budżet, okolica i metraż to zwykłe informacje. NIE dotyczy: ofert „sprzedam / wynajmę / zamienię swoje mieszkanie, dom, działkę” (grupa) oraz pośredników, biur nieruchomości, inwestorów i firm skupujących nieruchomości (reklama).
- Szukanie WSPÓŁLOKATORA lub współlokatorki do wspólnego wynajmu mieszkania (np. „czy znajdzie się pani, która chciałaby razem wynajmować mieszkanie z zamykanymi pokojami”, „szukam współlokatora do dwupokojowego”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), automat może to puścić sam. Preferencja płci („pani”, „pan”), wzmianka o dzieciach, zwierzętach czy niepaleniu to zwykła informacja, NIE dyskryminacja. Nadal do ręcznej oceny: podteksty seksualne lub randkowe, „mieszkanie za usługi”, prośby o przelew/zaliczkę, dane kontaktowe, wykluczanie ze względu na narodowość, rasę lub religię.
- OGŁOSZENIA O PRACĘ (ktoś daje pracę albo jej szuka, osoba prywatna lub firma) PUBLIKUJEMY na stronie, ale dopiero gdy są kompletne. Kategorie: oferta_pracy (ktoś szuka pracownika, opiekunki, fachowca do stałej lub dorywczej pracy) i szukam_pracy (ktoś oferuje siebie do pracy). Niezbędne: jaka praca, miejsce, godziny lub dyspozycyjność, STAWKA w złotych (kwota lub widełki, samo „do uzgodnienia” nie wystarczy) i kontakt. Gdy czegoś z tego brakuje: werdykt reject i suggested_preset „praca” (daje pracę) albo „szukam_pracy” (szuka pracy) – automat sam wysyła prośbę o uzupełnienie. Gdy jest komplet: werdykt publish, decyduje moderator. Nazwy stanowisk i treść muszą być neutralne płciowo (wymóg Kodeksu pracy). NIE dotyczy: jednorazowej pomocy przy przeprowadzce lub przenoszeniu (pomoc_dorazna), korepetycji, próśb o polecenie fachowca („polećcie elektryka”) ani pytań, jak się gdzieś pracuje.
- Prywatne ogłoszenie drobne osoby prywatnej: kupię / sprzedam / oddam / przyjmę / zamienię rzecz (np. „kupię konsolę Xbox do 2500 zł”, „kupię podnośnik”, „sprzedam sprzęt z domowej siłowni”, „ktoś chętny na rozpałkę”, „przyjmę stare książki”, „ma ktoś do oddania drapak dla kota”, link do OLX/Vinted) – to ogłoszenie na grupę: werdykt reject, kategoria ogloszenie_drobne, suggested_preset „grupa”. Takie wiadomości automat sam odsyła na grupę. NIE dotyczy: zwierząt (szablon „Zwierzęta”), regularnej sprzedaży własnych wyrobów lub usług (pierogi na zamówienie, smalec, drewno na sprzedaż, usługi – to reklama), szukania mieszkania, domu, działki, garażu lub lokalu, także do kupienia (publikujemy), zgubionych/znalezionych rzeczy (publikujemy).
- WYJĄTEK od zasady o ogłoszeniach drobnych – PILNA PROŚBA O RZECZ lub pilna odsprzedaż: osoba prywatna szuka konkretnej rzeczy (kupi, pożyczy, przyjmie, „ma ktoś może…?”, „odsprzeda ktoś?”) albo sama chce coś szybko odsprzedać, i z treści wynika, dlaczego to pilne: awaria lub nagła sytuacja, święta, sklepy zamknięte (niedziela, noc), rzecz potrzebna na dziś lub jutro, bilet na wydarzenie albo przejazd w ciągu około tygodnia (np. „czy ma ktoś przewód zapłonowy do Forda Focusa? Sklepy czynne od poniedziałku, a kuna przegryzła”, „bardzo pilne, czy ma ktoś odsprzedać kuchenkę elektryczną, znajomi zostali bez kuchenki na święta”, „odsprzedam dwa bilety na jutrzejszy koncert, nie mogę iść”, „kupię bilet na sobotni mecz”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pomoc_dorazna, suggested_preset pusty), NIE odsyłamy na grupę; automat może to puścić sam. Pozostałe zasady obowiązują bez zmian: leki zawsze odrzucamy, także pilne; bez zwierząt, alkoholu, papierosów, próśb o pieniądze i reklamy; bilety tylko od osoby prywatnej, pojedyncze, bez zarabiania na odsprzedaży i nie od organizatora. Nadal na grupę: zwykłe kupię/sprzedam/oddam bez powodu do pośpiechu, także z samym słowem „pilnie” („pilnie kupię Xboxa”, „pilnie sprzedam szafę”).
- Pytanie, GDZIE lub U KOGO coś załatwić: gdzie kupić, gdzie sprzedać, kto skupuje, gdzie oddać, kto naprawia (np. „jest ktoś, kto skupuje auta niekompletne, bez kwita i uszkodzone? mam kilka i chciałbym się pozbyć”, „czy ktoś skupuje zepsute laptopy?”, „gdzie w Koszalinie kupię dobre szachy?”) – to pytanie o usługę lub miejsce, a nie ogłoszenie drobne: PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie, suggested_preset pusty), NIE odsyłamy na grupę, także gdy autor wspomina, że ma coś do sprzedania lub oddania; automat może to puścić sam. Pozostałe zasady obowiązują bez zmian (leki, zwierzęta, rzeczy zakazane, kradzione, reklama). NIE dotyczy: ogłoszenia konkretnej rzeczy z ceną lub opisem („sprzedam Golfa, 5000 zł”), szukania rzeczy od osób prywatnych („kupię…”, „czy ma ktoś na sprzedaż / do oddania…”) – to grupa, chyba że pilne – ani firmy, która sama skupuje lub oferuje usługę (reklama).
- Prośba o polecenie (np. „polećcie dobrego mechanika”) to zwykłe pytanie – NIE jest reklamą.
- Wpisy z nazwiskami, numerami telefonów, adresami prywatnych osób – anonimizujemy.
- Ostrzeżenia przed złodziejami/oszustami publikujemy bez danych osobowych i bez rozpoznawalnych twarzy.
- Na zdjęciach zakrywamy tablice rejestracyjne i twarze osób postronnych.
- Zgubione dokumenty: zostaje tylko imię i pierwsza litera nazwiska, reszta danych zakryta.`,
  template_commercial: `Cześć! Dzięki za wiadomość 🙂 Twoja treść ma charakter komercyjny (reklama / sprzedaż / promocja), a takich wpisów nie publikujemy bezpłatnie. Chętnie przedstawimy ofertę płatnej publikacji na Spotted Koszalin – daj znać, jeśli chcesz poznać szczegóły!`,
  template_reject: `Cześć! Dziękujemy za wiadomość, niestety nie możemy jej opublikować, ponieważ nie spełnia zasad naszej strony.`,
  template_published: `Twój post został opublikowany! 🎉
Zobacz: {link}

Pozdrawiam, Spotted Koszalin

Jeśli podoba Ci się nasza praca, możesz postawić nam kawę: https://buycoffee.to/spottedkoszalin ☕ Dzięki!`,
  // Wiadomość do autora, gdy moderator usunie jego post z Facebooka ({tresc} = początek posta; pusty = nie wysyłaj).
  template_deleted: `Cześć! Twój post został usunięty z naszej strony na Facebooku.
Chodzi o post: {tresc}

Jeśli masz pytania, odpisz na tę wiadomość.

Pozdrawiamy, Spotted Koszalin`,
  presets: '', // JSON z listą szybkich odpowiedzi (pusty = domyślne, patrz DEFAULT_PRESETS)
  // 1 = wiadomości po decyzji / w otwartej rozmowie idą do „Rozmów” (albo „dzięki” – nigdzie); 0 = wszystko do „Do decyzji”.
  smart_routing: '0',
  // 1 = AI samo publikuje bardzo bezpieczne posty tekstowe (bez zdjęć/wideo), po podwójnej ocenie i z czasem na wycofanie.
  auto_publish: '1',
  // Początki słów, które panel zakrywa gwiazdkami w poprawionych wersjach (po przecinku).
  censor_words: 'fajerwerk, petard, pirotechni, sztuczn ogni',
};

export const HELP_RULE_ADD = `- WYJĄTEK od zasady o grupie: krótkie, jednorazowe prośby o pomoc fizyczną – ktoś szuka ludzi do przeprowadzki, przeniesienia, wniesienia lub zniesienia czegoś (mebli, lady, pralki itp.) na konkretny dzień – PUBLIKUJEMY na stronie (werdykt publish, kategoria pomoc_dorazna), NIE odsyłamy na grupę. Ludzie potrzebują tej pomocy szybko. Warunek: brak negatywnego podtekstu, zagrożeń i rzeczy zakazanych (np. przenoszenie czegoś podejrzanego, nielegalna praca), brak reklamy firmy przeprowadzkowej.`;

export const VET_RULE_ADD = `- Pytania o weterynarza („szukam weterynarza na dziś”, „czy jest otwarty jakiś weterynarz”, „o której przyjmuje weterynarz X”, polecenie dobrego weterynarza) PUBLIKUJEMY na stronie jako pilną pomoc (werdykt publish, kategoria pomoc_dorazna) – szybka odpowiedź społeczności może uratować zwierzę. To NIE jest post o adopcji ani o lekach. Warunek: bez negatywnych opinii, skarg czy oskarżeń wobec weterynarza (takie idą do ręcznej oceny).`;

export const KOR_RULE_ADD = `- Osoby SZUKAJĄCE korepetycji (matematyka, języki, fizyka, chemia, przygotowanie do matury/egzaminu ósmoklasisty, pomoc w nauce szkolnej i studiach) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę. To nie jest reklama. Uwaga: OFERTA korepetytora („udzielę korepetycji”, cennik, reklama szkoły językowej) to nadal treść komercyjna.`;

export const ZG_RULE_ADD = `- Znalezione/zgubione karty płatnicze, dokumenty, portfele (bez zdjęcia): PEŁNE imię + skrócone lub ocenzurowane nazwisko (np. „Michał Dz.”, „Anna K.”, „Jan Kow***”) jest OK – publikujemy (werdykt publish). Nie wolno: pełnego imienia i pełnego nazwiska razem, numeru karty/dokumentu, PESEL, adresu.`;

export const FIN_RULE_ADD = `- Prośby o polecenie doradcy kredytowego, kancelarii lub prawnika (np. sprawy WIBOR, frankowicze, kredyt hipoteczny, upadłość, spadek, rozwód) – PUBLIKUJEMY (werdykt publish, kategoria pytanie_polecenie). To zwykłe pytanie, nie temat kontrowersyjny. Warunek: grzecznie, bez oszczerstw i oskarżeń („bank mnie oszukał”, „złodzieje z banku X”) – takie idą do ręcznej oceny. Oferta kancelarii/doradcy to nadal reklama.`;

export const LOK_RULE_ADD = `- Szukanie lokalu do kupienia lub wynajęcia pod działalność (np. „szukam lokalu pod salon beauty, ok. 40–50 m²”, „szukam lokalu pod gabinet/warsztat/biuro”) – PUBLIKUJEMY normalnie na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę. To prośba mieszkańca o pomoc, a nie reklama. Warunek: działalność nie jest gorsząca ani zakazana (np. sex shop, agencja towarzyska, dopalacze, hazard, sklep z alkoholem nocą) i wpis nie jest ofertą biura nieruchomości ani reklamą firmy. Ogłoszenia „wynajmę/sprzedam swój lokal” to nadal ogłoszenie drobne na grupę.`;
export const PRACA_RULE_ADD = `- OGŁOSZENIA O PRACĘ (ktoś daje pracę albo jej szuka, osoba prywatna lub firma) PUBLIKUJEMY na stronie, ale dopiero gdy są kompletne. Kategorie: oferta_pracy (ktoś szuka pracownika, opiekunki, fachowca do stałej lub dorywczej pracy) i szukam_pracy (ktoś oferuje siebie do pracy). Niezbędne: jaka praca, miejsce, godziny lub dyspozycyjność, STAWKA w złotych (kwota lub widełki, samo „do uzgodnienia” nie wystarczy) i kontakt. Gdy czegoś z tego brakuje: werdykt reject i suggested_preset „praca” (daje pracę) albo „szukam_pracy” (szuka pracy) – automat sam wysyła prośbę o uzupełnienie. Gdy jest komplet: werdykt publish, decyduje moderator. Nazwy stanowisk i treść muszą być neutralne płciowo (wymóg Kodeksu pracy). NIE dotyczy: jednorazowej pomocy przy przeprowadzce lub przenoszeniu (pomoc_dorazna), korepetycji, próśb o polecenie fachowca („polećcie elektryka”) ani pytań, jak się gdzieś pracuje.`;
export const MIESZK_RULE_ADD = `- Osoba prywatna SZUKAJĄCA mieszkania lub pokoju do wynajęcia na własne potrzeby (np. „szukam kawalerki do wynajęcia”, „szukam mieszkania 2-pokojowego od stycznia”, „para szuka mieszkania”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę; automat może to puścić sam. Warunek: brak podejrzanych lub złych treści (np. „tylko dla…” z dyskryminacją, podteksty seksualne, mieszkanie „na godziny”, prośby o przelew/zaliczkę, linki, ukryta reklama). NIE dotyczy: ofert „wynajmę/sprzedam mieszkanie” oraz pośredników i biur nieruchomości – to nadal grupa lub reklama.`;
export const TRANSP_RULE_ADD = `- SZUKANIE TRANSPORTU przez osobę prywatną: podwózka, przejazd, przewiezienie siebie, zwierzęcia lub rzeczy (np. „poszukuję osoby, która zawiezie mnie i dwa pieski 30 km od Koszalina i z powrotem w poniedziałek rano, wynagrodzenie do uzgodnienia”, „czy ktoś jedzie jutro do Gdańska i zabierze jedną osobę?”, „kto przewiezie kanapę?”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pomoc_dorazna), NIE odsyłamy na grupę; automat może to puścić sam. Zapłata za przejazd i zwierzę jako pasażer nie przeszkadzają. NIE dotyczy: osób OFERUJĄCYCH przejazd lub wolne miejsca w aucie (grupa) oraz firm przewozowych, taksówek i przeprowadzek (reklama). Gdy z treści wynika oddanie, sprzedaż lub adopcja zwierzęcia – obowiązują zasady o zwierzętach.`;
export const NIERUCH_RULE_ADD = `- SZUKANIE NIERUCHOMOŚCI przez osobę prywatną – do KUPIENIA lub wynajęcia: dom, mieszkanie, pokój, działka, garaż, miejsce postojowe, lokal (np. „poszukuję domu do zakupu w Koszalinie lub okolicy, może być do remontu, budżet do 600 000 zł”, „kupię mieszkanie 3-pokojowe”, „szukam garażu do wynajęcia”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), NIE odsyłamy na grupę; automat może to puścić sam. Podany budżet, okolica i metraż to zwykłe informacje. NIE dotyczy: ofert „sprzedam / wynajmę / zamienię swoje mieszkanie, dom, działkę” (grupa) oraz pośredników, biur nieruchomości, inwestorów i firm skupujących nieruchomości (reklama).`;
export const DROBNE_RULE_ADD = `- Prywatne ogłoszenie drobne osoby prywatnej: kupię / sprzedam / oddam / przyjmę / zamienię rzecz (np. „kupię konsolę Xbox do 2500 zł”, „kupię podnośnik”, „sprzedam sprzęt z domowej siłowni”, „ktoś chętny na rozpałkę”, „przyjmę stare książki”, „ma ktoś do oddania drapak dla kota”, link do OLX/Vinted) – to ogłoszenie na grupę: werdykt reject, kategoria ogloszenie_drobne, suggested_preset „grupa”. Takie wiadomości automat sam odsyła na grupę. NIE dotyczy: zwierząt (szablon „Zwierzęta”), regularnej sprzedaży własnych wyrobów lub usług (pierogi na zamówienie, smalec, drewno na sprzedaż, usługi – to reklama), szukania mieszkania, domu, działki, garażu lub lokalu, także do kupienia (publikujemy), zgubionych/znalezionych rzeczy (publikujemy).`;
export const PILNE_RULE_ADD = `- WYJĄTEK od zasady o ogłoszeniach drobnych – PILNA PROŚBA O RZECZ lub pilna odsprzedaż: osoba prywatna szuka konkretnej rzeczy (kupi, pożyczy, przyjmie, „ma ktoś może…?”, „odsprzeda ktoś?”) albo sama chce coś szybko odsprzedać, i z treści wynika, dlaczego to pilne: awaria lub nagła sytuacja, święta, sklepy zamknięte (niedziela, noc), rzecz potrzebna na dziś lub jutro, bilet na wydarzenie albo przejazd w ciągu około tygodnia (np. „czy ma ktoś przewód zapłonowy do Forda Focusa? Sklepy czynne od poniedziałku, a kuna przegryzła”, „bardzo pilne, czy ma ktoś odsprzedać kuchenkę elektryczną, znajomi zostali bez kuchenki na święta”, „odsprzedam dwa bilety na jutrzejszy koncert, nie mogę iść”, „kupię bilet na sobotni mecz”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pomoc_dorazna, suggested_preset pusty), NIE odsyłamy na grupę; automat może to puścić sam. Pozostałe zasady obowiązują bez zmian: leki zawsze odrzucamy, także pilne; bez zwierząt, alkoholu, papierosów, próśb o pieniądze i reklamy; bilety tylko od osoby prywatnej, pojedyncze, bez zarabiania na odsprzedaży i nie od organizatora. Nadal na grupę: zwykłe kupię/sprzedam/oddam bez powodu do pośpiechu, także z samym słowem „pilnie” („pilnie kupię Xboxa”, „pilnie sprzedam szafę”).`;
export const GDZIE_RULE_ADD = `- Pytanie, GDZIE lub U KOGO coś załatwić: gdzie kupić, gdzie sprzedać, kto skupuje, gdzie oddać, kto naprawia (np. „jest ktoś, kto skupuje auta niekompletne, bez kwita i uszkodzone? mam kilka i chciałbym się pozbyć”, „czy ktoś skupuje zepsute laptopy?”, „gdzie w Koszalinie kupię dobre szachy?”) – to pytanie o usługę lub miejsce, a nie ogłoszenie drobne: PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie, suggested_preset pusty), NIE odsyłamy na grupę, także gdy autor wspomina, że ma coś do sprzedania lub oddania; automat może to puścić sam. Pozostałe zasady obowiązują bez zmian (leki, zwierzęta, rzeczy zakazane, kradzione, reklama). NIE dotyczy: ogłoszenia konkretnej rzeczy z ceną lub opisem („sprzedam Golfa, 5000 zł”), szukania rzeczy od osób prywatnych („kupię…”, „czy ma ktoś na sprzedaż / do oddania…”) – to grupa, chyba że pilne – ani firmy, która sama skupuje lub oferuje usługę (reklama).`;
export const WSPOL_RULE_ADD = `- Szukanie WSPÓŁLOKATORA lub współlokatorki do wspólnego wynajmu mieszkania (np. „czy znajdzie się pani, która chciałaby razem wynajmować mieszkanie z zamykanymi pokojami”, „szukam współlokatora do dwupokojowego”) – PUBLIKUJEMY na stronie (werdykt publish, kategoria pytanie_polecenie), automat może to puścić sam. Preferencja płci („pani”, „pan”), wzmianka o dzieciach, zwierzętach czy niepaleniu to zwykła informacja, NIE dyskryminacja. Nadal do ręcznej oceny: podteksty seksualne lub randkowe, „mieszkanie za usługi”, prośby o przelew/zaliczkę, dane kontaktowe, wykluczanie ze względu na narodowość, rasę lub religię.`;
export const TOW_RULE_ADD = `- Szukanie towarzystwa do wspólnego wyjścia (impreza, potańcówka, koncert, spacer, sport, planszówki) – PUBLIKUJEMY (werdykt publish, kategoria szukanie_towarzystwa). Warunek: niewinnie i kulturalnie – bez wulgaryzmów, nachalności, podtekstów seksualnych, szukania partnera/randki, narkotyków, zapraszania do prywatnego mieszkania i bez reklamy klubu czy wydarzenia.`;

export const AUTO_RULES_ADD = `- NIE publikujemy pytań ani próśb o leki: zdobycie, zamienniki, dawkowanie, „kto ma / odsprzeda”, recepty, suplementy na choroby (ryzyko łamania standardów Facebooka i prawa farmaceutycznego).
- NIE publikujemy pytań o adopcję zwierząt („szukam psa/kota do adopcji”, „kto odda”, „gdzie adoptować”) – tak samo jak ogłoszeń o oddaniu czy sprzedaży zwierząt.`;

// Ogłoszenia o pracę: prośba o uzupełnienie. Pola takie jak na spottedkoszalin.pl/category/praca, bo strona robi z posta ogłoszenie.
export const JOB_PRESETS = [
  {
    id: 'praca', name: 'Dam pracę', action: 'reject',
    trigger: 'Ktoś DAJE pracę (osoba prywatna lub firma: szuka pracownika, opiekunki, niani, fachowca na stałe lub dorywczo), a w ogłoszeniu brakuje którejś z ważnych informacji: jaka praca, miejsce, godziny, stawka w złotych, kontakt.',
    text: `Cześć! Dzięki za ogłoszenie o pracę. Żeby je opublikować, potrzebujemy kilku konkretów. Skopiuj poniższą listę, uzupełnij i odeślij w jednej wiadomości:

Kogo szukasz:
Na czym polega praca:
Miejsce pracy (miasto, dzielnica lub ulica):
Dni i godziny:
Etat, część etatu czy dorywczo:
Stawka (za godzinę, miesiąc lub całość, na rękę czy brutto):
Rodzaj umowy:
Od kiedy:
Wymagania:
Firma czy osoba prywatna (firma: podaj nazwę):
Kontakt do ogłoszenia (telefon lub e-mail):

Stawka jest obowiązkowa, mogą być widełki. Bez niej nie opublikujemy ogłoszenia. Konieczne są też: miejsce, godziny i kontakt. Resztę wpisz, jeśli wiesz.

Nie podawaj wymagań co do płci, wieku czy narodowości, bo może to być uznane za dyskryminację. Nazwę stanowiska zapiszemy neutralnie (np. „opiekun / opiekunka”), bo wymaga tego Kodeks pracy.

Ogłoszenie razem z kontaktem będzie widoczne publicznie na naszym Facebooku i może trafić na https://spottedkoszalin.pl/category/praca`,
  },
  {
    id: 'szukam_pracy', name: 'Szukam pracy', action: 'reject',
    trigger: 'Ktoś SZUKA pracy dla siebie (oferuje siebie do pracy, stałej lub dorywczej), a w ogłoszeniu brakuje którejś z ważnych informacji: jakiej pracy szuka, okolica, dyspozycyjność, oczekiwana stawka w złotych, kontakt.',
    text: `Cześć! Chętnie pomożemy w szukaniu pracy. Żeby opublikować ogłoszenie, potrzebujemy kilku konkretów. Skopiuj poniższą listę, uzupełnij i odeślij w jednej wiadomości:

Jakiej pracy szukasz:
Doświadczenie i umiejętności:
Gdzie możesz pracować (miasto, okolica, dojazd):
Dni i godziny:
Etat, część etatu czy dorywczo:
Oczekiwana stawka (za godzinę lub miesiąc, na rękę):
Od kiedy możesz zacząć:
Prawo jazdy (jeśli masz, to jaka kategoria):
Imię lub pseudonim:
Kontakt do ogłoszenia (telefon lub e-mail):

Oczekiwana stawka jest obowiązkowa, mogą być widełki. Bez niej nie opublikujemy ogłoszenia. Konieczne są też: rodzaj pracy, godziny i kontakt. Resztę wpisz, jeśli chcesz.

Nie wysyłaj nam numeru PESEL, adresu zamieszkania ani skanów dokumentów.

Ogłoszenie razem z kontaktem będzie widoczne publicznie na naszym Facebooku i może trafić na https://spottedkoszalin.pl/category/praca`,
  },
];

// Szybkie odpowiedzi: treść + wyzwalacz (kiedy AI ma zaproponować) + akcja po wysłaniu.
// Akcje: reject (odrzuć), commercial (oznacz jako reklama), conversation (przenieś do rozmów).
export const DEFAULT_PRESETS = [
  {
    id: 'grupa', name: 'Do grupy', action: 'reject',
    trigger: 'Prywatne ogłoszenie drobne, które nie pasuje na główny profil, ale pasuje do grupy: sprzedam / kupię / oddam / zamienię przedmioty (osoba prywatna, nie firma), oferty sprzedaży lub wynajmu mieszkania/pokoju/domu (osoba SZUKAJĄCA nieruchomości do kupienia lub wynajęcia – publikujemy na profilu), korepetycje, oferty podwózek i przewozów (osoba SZUKAJĄCA transportu – publikujemy na profilu), drobne usługi osób prywatnych. NIE dotyczy zgubionych/znalezionych rzeczy i zwierząt – te publikujemy na profilu – ani ogłoszeń o pracę.',
    text: `Hej, takich postów nie wrzucamy na główny profil, ale idealnie pasują na naszą grupę.
Dodaj swoje ogłoszenie bezpośrednio tutaj: 👉 https://www.facebook.com/groups/grupaspottedkoszalin/`,
  },
  ...JOB_PRESETS,
  {
    id: 'reklama', name: 'Reklama', action: 'commercial',
    trigger: 'Firma, sklep, salon, lokal lub osoba prowadząca działalność chce za darmo wypromować biznes, usługę, produkt, otwarcie, promocję, płatne wydarzenie. NIE dotyczy ogłoszeń o pracę.',
    text: `Hej!
Przesłana przez Ciebie wiadomość ma charakter komercyjny/reklamowy, a takich treści nie publikujemy bezpłatnie na naszej stronie.
Jeśli jednak zależy Ci na dotarciu ze swoją ofertą do naszych odbiorców, chętnie podeślemy nasz cennik reklamowy. Daj znać, czy jesteś zainteresowany!`,
  },
  {
    id: 'cennik', name: 'Cennik', action: 'conversation',
    trigger: 'Ktoś pyta o cenę, cennik lub możliwość wykupienia reklamy na Spotted Koszalin albo odpowiada, że jest zainteresowany (np. „tak, poproszę cennik”) po wcześniejszej wiadomości o treści reklamowej.',
    text: `Dzień dobry! 🙋🏻‍♂️
Chcesz dotrzeć ze swoją ofertą do szerokiego grona mieszkańców? Poznaj nasze aktualne opcje reklamowe na Spotted Koszalin (https://www.facebook.com/spottedkoszalinplus2/):

🚀 POSTY I RELACJE•
1 post: 45 zł | 5 postów: 200 zł | 10 postów: 350 zł
1x Stories: 30 zł | 5x Stories: 120 zł | 10x Stories: 220 zł

🔥 NOWE PAKIETY (Najbardziej opłacalne)•
3 posty + 3x Stories: 180 zł
5 postów + 5x Stories: 280 zł

📌 POSTY PRZYPIĘTE NA GÓRZE STRONY•
1. miejsce: 150 zł/tydz. lub 350 zł/m-c
2. miejsce: 100 zł/tydz. lub 250 zł/m-c

🌟 GRUPA SPOTTED KOSZALIN (https://www.facebook.com/groups/grupaspottedkoszalin)
Reklama - zdjęcie w tle: 400 zł/m-c

Podane ceny to kwoty brutto. Oczywiście wystawiamy fakturę.

🤔 Planujesz dłuższą kampanię? Z chęcią wynegocjujemy indywidualne warunki!
W razie pytań jestem do dyspozycji.

Pozdrawiamy! Spotted Koszalin 👋🏻`,
  },
  {
    id: 'zwierzeta', name: 'Zwierzęta', action: 'reject',
    trigger: 'Prywatne ogłoszenie o adopcji, oddaniu, sprzedaży lub rozmnażaniu zwierząt (np. „oddam kotki”, „szukam domu dla psa”, „sprzedam szczeniaki”, „szukam samca do krycia”). NIE dotyczy zgubionych ani znalezionych zwierząt oraz ostrzeżeń – te publikujemy.',
    text: `Cześć,
Niestety nie możemy opublikować Twojej wiadomości na naszej tablicy.
Algorytmy Facebooka traktują prywatne ogłoszenia o adopcji zwierząt jako naruszenie regulaminu i bardzo surowo za to karzą (zablokowaniem, a nawet usunięciem strony).
Mimo najszczerszych chęci nie możemy podjąć takiego ryzyka.

Zachęcamy do zamieszczenia ogłoszenia na dedykowanych portalach lub kontaktu z lokalnymi organizacjami pomagającymi zwierzętom.`,
  },
  {
    id: 'timeout', name: 'Time out', action: 'reject',
    trigger: 'Sprawa jest już nieaktualna, bo wiadomość czekała zbyt długo (wydarzenie już minęło, „dziś wieczorem…” sprzed kilku dni, zgubę już pewnie znaleziono) albo autor pyta, dlaczego jego post się nie pojawił, a publikacja nie ma już sensu.',
    text: `Cześć!
Przepraszamy, że Twój post nie pojawił się w oczekiwanym przez Ciebie czasie.
Zachęcamy do podsyłania wiadomości w przyszłości – do usłyszenia! 👋`,
  },
  {
    id: 'odrzucenie', name: 'Odrzucenie', action: 'reject',
    trigger: 'Ogólne odrzucenie – treść łamie prawo, standardy Facebooka lub zasady strony, a żaden inny szablon nie pasuje.',
    text: `Cześć! Dziękujemy za wiadomość, niestety nie możemy jej opublikować, ponieważ nie spełnia zasad naszej strony.`,
  },
];
export const PRESET_ACTIONS = ['reject', 'commercial', 'conversation'];

export function getPresets(settings = getSettings()) {
  try {
    const list = JSON.parse(settings.presets || '');
    if (Array.isArray(list) && list.length) return list;
  } catch { /* domyślne */ }
  // Pierwsze uruchomienie: domyślne szablony; ogólne odrzucenie przejmuje wcześniej zapisaną treść.
  return DEFAULT_PRESETS.map((p) => (p.id === 'odrzucenie' && settings.template_reject ? { ...p, text: settings.template_reject } : { ...p }));
}

export function sanitizePresets(list) {
  if (!Array.isArray(list)) throw new Error('Nieprawidłowa lista szablonów');
  const used = new Set();
  return list.map((p, i) => {
    let id = String(p.id || p.name || `szablon${i}`).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l')
      .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `szablon${i}`;
    while (used.has(id)) id += '_';
    used.add(id);
    return {
      id, name: String(p.name || id).slice(0, 40), action: PRESET_ACTIONS.includes(p.action) ? p.action : 'reject',
      trigger: String(p.trigger || '').slice(0, 1000), text: String(p.text || '').slice(0, 2000),
    };
  }).filter((p) => p.text.trim());
}

// Wstawia link do posta w miejsce {link}; gdy znacznika brak – dodaje link pod pierwszą linijką.
export function fillPublishedTemplate(template, link) {
  const t = String(template || '').trim();
  if (!t) return '';
  if (t.includes('{link}')) return t.replaceAll('{link}', link);
  const [first, ...rest] = t.split('\n');
  return [first, `Zobacz: ${link}`, ...rest].join('\n');
}

// Wstawia początek posta w miejsce {tresc}; post bez tekstu (samo zdjęcie) → „zdjęcie bez opisu”.
export function fillDeletedTemplate(template, postText) {
  const t = String(postText || '').replace(/\s+/g, ' ').trim();
  const chars = [...t];
  const short = chars.length > 80 ? `${chars.slice(0, 80).join('').trimEnd()}…` : t;
  return String(template || '').trim().replaceAll('{tresc}', () => (short ? `„${short}”` : 'zdjęcie bez opisu'));
}

// Jednorazowe zmiany zapisanych ustawień (np. 2026-11-08: odstęp 5 min, bez ciszy nocnej).
export function migrateSettings() {
  const has = (k) => db.prepare('SELECT 1 FROM settings WHERE key = ?').get(k);
  if (!has('migr_2026_11_interval5')) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('interval_minutes', '5') ON CONFLICT(key) DO UPDATE SET value = '5'").run();
    db.prepare("DELETE FROM settings WHERE key IN ('quiet_from', 'quiet_to')").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_11_interval5', '1')").run();
  }
  // 2026-11-29: zasady o lekach i adopcji zwierząt dopisane do zapisanych (własnych) zasad strony.
  if (!has('migr_2026_11_rules_leki')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/leki/i.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${AUTO_RULES_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_11_rules_leki', '1')").run();
  }
  // 2026-11-30: prośby o pomoc przy przeprowadzce/przenoszeniu – na stronę, nie na grupę.
  if (!has('migr_2026_11_rules_pomoc')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/pomoc_dorazna/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${HELP_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_11_rules_pomoc', '1')").run();
  }
  // 2026-11-30: pytania o weterynarza – na stronę jako pilna pomoc.
  if (!has('migr_2026_11_rules_wet')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/weterynarz/i.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${VET_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_11_rules_wet', '1')").run();
  }
  // 2026-11-30: szukanie korepetycji – na stronę.
  if (!has('migr_2026_11_rules_korki')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/korepetycj/i.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${KOR_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_11_rules_korki', '1')").run();
  }
  // 2026-12-01: znalezione karty/dokumenty – imię + skrót nazwiska wystarczy.
  if (!has('migr_2026_12_rules_zgubione')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/Michał Dz/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${ZG_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_zgubione', '1')").run();
  }
  // 2026-12-02: polecenie kancelarii / doradcy kredytowego – na stronę.
  if (!has('migr_2026_12_rules_kancelaria')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/doradcy kredytowego/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${FIN_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_kancelaria', '1')").run();
  }
  // 2026-12-03: szukanie towarzystwa na wyjście – na stronę.
  if (!has('migr_2026_12_rules_towarzystwo')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/szukanie_towarzystwa/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${TOW_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_towarzystwo', '1')").run();
  }
  // 2026-12-07: szukanie lokalu pod działalność – na stronę.
  if (!has('migr_2026_12_rules_lokal')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/Szukanie lokalu do kupienia/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${LOK_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_lokal', '1')").run();
  }
  // 2026-12-07: osoby szukające pracy – automat odsyła na grupę.
  if (!has('migr_2026_12_rules_praca')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/szukam_pracy/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${PRACA_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_praca', '1')").run();
  }
  // 2026-12-07: szukanie mieszkania na wynajem na własne potrzeby – na stronę.
  if (!has('migr_2026_12_rules_mieszkanie')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/SZUKAJĄCA mieszkania/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${MIESZK_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_mieszkanie', '1')").run();
  }
  // 2026-12-07: kupię/sprzedam/oddam od osób prywatnych – automat odsyła na grupę.
  if (!has('migr_2026_12_rules_drobne')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/ogloszenie_drobne/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${DROBNE_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_drobne', '1')").run();
  }
  // 2026-12-08: szukanie współlokatora – na stronę.
  if (!has('migr_2026_12_rules_wspollokator')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/WSPÓŁLOKATORA/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${WSPOL_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_wspollokator', '1')").run();
  }
  // 2026-12-25: pilna prośba o rzecz i pytania „gdzie / kto skupuje” – na stronę, nie na grupę.
  if (!has('migr_2026_12_rules_pilne')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/PILNA PROŚBA O RZECZ/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${PILNE_RULE_ADD}\n${GDZIE_RULE_ADD}`);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_rules_pilne', '1')").run();
  }
  // 2026-12-31: ogłoszenia o pracę (daję / szukam) – prośba o uzupełnienie zamiast reklamy i odsyłania na grupę.
  if (!has('migr_2026_12_ogloszenia_praca')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur) {
      const lines = cur.value.replace('ofert pracy od firm, ', '').replace(', praca dorywcza)', ')').split('\n').filter((l) => !/kategoria szukam_pracy/.test(l));
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${lines.join('\n').trimEnd()}\n${PRACA_RULE_ADD}`);
    }
    const saved = db.prepare("SELECT value FROM settings WHERE key = 'presets'").get();
    let list = null;
    try { list = JSON.parse(saved?.value || ''); } catch { /* domyślne szablony mają już te zmiany */ }
    if (Array.isArray(list) && list.length) {
      for (const p of list) {
        if (p.id === 'grupa') p.trigger = String(p.trigger || '').replace('praca dorywcza, ', '') + ' NIE dotyczy ogłoszeń o pracę.';
        if (p.id === 'reklama') p.trigger = String(p.trigger || '').replace(' albo ofertę pracy', '') + ' NIE dotyczy ogłoszeń o pracę.';
      }
      const at = list.findIndex((p) => p.id === 'grupa') + 1;
      list.splice(at, 0, ...JOB_PRESETS.filter((j) => !list.some((p) => p.id === j.id)));
      db.prepare("UPDATE settings SET value = ? WHERE key = 'presets'").run(JSON.stringify(list));
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_ogloszenia_praca', '1')").run();
  }
  // 2026-12-31: neutralne płciowo ogłoszenia o pracę – dopisek w zasadach i w szablonie (jeśli moderator go nie zmienił).
  if (!has('migr_2026_12_praca_neutralnie')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/neutralne płciowo/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n- Ogłoszenia o pracę: nazwy stanowisk i treść muszą być neutralne płciowo (wymóg Kodeksu pracy).`);
    }
    try {
      const list = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'presets'").get()?.value || '');
      const p = list.find((x) => x.id === 'praca');
      const end = 'bo może to być uznane za dyskryminację.';
      if (p?.text.includes(end) && !p.text.includes('neutralnie')) {
        p.text = p.text.replace(end, `${end} Nazwę stanowiska zapiszemy neutralnie (np. „opiekun / opiekunka”), bo wymaga tego Kodeks pracy.`);
        db.prepare("UPDATE settings SET value = ? WHERE key = 'presets'").run(JSON.stringify(list));
      }
    } catch { /* domyślne szablony mają już dopisek */ }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_praca_neutralnie', '1')").run();
  }
  // 2027-01-02: szukanie nieruchomości (także do kupienia) – na stronę, nie na grupę.
  if (!has('migr_2027_01_nieruchomosci')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/SZUKANIE NIERUCHOMOŚCI/.test(cur.value)) {
      const rules = cur.value
        .replace('(sprzedam/kupię/oddam, mieszkania) odsyłamy', '(sprzedam/kupię/oddam rzecz, oferty sprzedaży i wynajmu mieszkań) odsyłamy')
        .replace('szukania mieszkania lub lokalu (publikujemy)', 'szukania mieszkania, domu, działki, garażu lub lokalu, także do kupienia (publikujemy)');
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${rules.trimEnd()}\n${NIERUCH_RULE_ADD}`);
    }
    try {
      const list = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'presets'").get()?.value || '');
      const p = list.find((x) => x.id === 'grupa');
      const next = p?.trigger?.replace('oferty wynajmu mieszkania/pokoju (osoba SZUKAJĄCA mieszkania na własne potrzeby – publikujemy na profilu)', 'oferty sprzedaży lub wynajmu mieszkania/pokoju/domu (osoba SZUKAJĄCA nieruchomości do kupienia lub wynajęcia – publikujemy na profilu)');
      if (next && next !== p.trigger) {
        p.trigger = next;
        db.prepare("UPDATE settings SET value = ? WHERE key = 'presets'").run(JSON.stringify(list));
      }
    } catch { /* domyślne szablony mają już tę zmianę */ }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2027_01_nieruchomosci', '1')").run();
  }
  // 2027-01-02: szukanie transportu – na stronę, nie na grupę.
  if (!has('migr_2027_01_transport')) {
    const cur = db.prepare("SELECT value FROM settings WHERE key = 'page_rules'").get();
    if (cur && !/SZUKANIE TRANSPORTU/.test(cur.value)) {
      db.prepare("UPDATE settings SET value = ? WHERE key = 'page_rules'").run(`${cur.value.trimEnd()}\n${TRANSP_RULE_ADD}`);
    }
    try {
      const list = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'presets'").get()?.value || '');
      const p = list.find((x) => x.id === 'grupa');
      const next = p?.trigger?.replace('podwózki i przewozy,', 'oferty podwózek i przewozów (osoba SZUKAJĄCA transportu – publikujemy na profilu),');
      if (next && next !== p.trigger) {
        p.trigger = next;
        db.prepare("UPDATE settings SET value = ? WHERE key = 'presets'").run(JSON.stringify(list));
      }
    } catch { /* domyślne szablony mają już tę zmianę */ }
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2027_01_transport', '1')").run();
  }
  // 2026-12-01: licznik kosztów AI wyzerowany na prośbę moderatora (liczymy od chwili wdrożenia).
  if (!has('cost_reset_at')) db.prepare("INSERT INTO settings (key, value) VALUES ('cost_reset_at', ?)").run(String(Date.now()));
  // 2026-12-03: licznik kosztów ma liczyć od 1 grudnia, od północy czasu polskiego.
  if (!has('migr_2026_12_cost_from_midnight')) {
    db.prepare("UPDATE settings SET value = ? WHERE key = 'cost_reset_at'").run(String(Date.parse('2026-12-01T00:00:00+01:00')));
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_2026_12_cost_from_midnight', '1')").run();
  }
  return true;
}

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of rows) s[r.key] = r.value;
  return s;
}

export function saveSettings(patch) {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, k)) continue;
    stmt.run(k, k === 'presets' ? JSON.stringify(sanitizePresets(typeof v === 'string' ? JSON.parse(v) : v)) : String(v));
  }
  return getSettings();
}
