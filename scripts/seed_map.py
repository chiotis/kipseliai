"""One-off (2026-12-04): adds each programme's `map` field, reproducing the original home page map."""
import json, glob
M = {
 'diadromi-fysis-kai-politismou-aitoloakarnanias': (['aitoloakarnania'], None, 'Διαδρομή Φύσης και Πολιτισμού Αιτωλοακαρνανίας'),
 'dimou-sikyonion-dimou-xylokastrou': (['korinthia'], None, 'Ο.Χ.Ε. Δήμου Σικυωνίων - Δήμου Ξυλοκάστρου – Ευρωστίνης'),
 'oche-thessalias': (['karditsas', 'trikalon', 'magnisias', 'larisas'], None, 'Ο.Χ.Ε. Θεσσαλίας'),
 'diadromi-fysis-kai-politismou-stereas-elladas-oidipous': (['evoias', 'evoiameta', 'skyros', 'voiotia', 'fokida', 'evrytanias', 'fthiotidas'], None, 'Διαδρομή Φύσης και Πολιτισμού Στερεάς Ελλάδας - ΟΙΔΙΠΟΥΣ'),
 'evia-meta': (['evoiameta'], None, 'Εύβοια Μετά'),
 'via-egnatia': (['evros', 'dramas', 'kavalas', 'xanthis', 'rodopis'], None, 'Via Egnatia'),
 'evros-meta': (['evros'], None, 'Έβρος Μετά'),
 'dytiki-makedonia-limnon-kai-potamon-dytikis-makedonias': (['kastorias', 'kozanis', 'grevenon', 'florinas'], None, 'O.X.E. Λιμνών και Ποταμών Δυτικής Μακεδονίας'),
 'politistiki-diadromi-archaion-theatron-ipeirou': (['prevezis', 'artas', 'ioanninon', 'thesprotias'], None, 'Πολιτιστική Διαδρομή Αρχαίων Θέατρων Ηπείρου'),
 'emvlimatikon-diadromon-perivallon-kai-politismos-tis-perifereias-kritis': (['lasithiou', 'irakleiou', 'rethimnis', 'chanion'], None, 'Εμβληματικών Διαδρομών / Περιβάλλον και Πολιτισμός της Περιφέρειας Κρήτης'),
 'trilogia-tis-attikis-athina-elefsina-lavrio': (['attikis', 'piraeus'], None, 'Τριλογία της Αττικής - Αθήνα – Ελευσίνα – Λαύριο'),
 'mesolongi-xiromero': ([], {'x': 99, 'y': 215, 'kind': 'mixed'}, 'Ο.Χ.Ε. Μεσολογγιου - Ξηρομεριου'),
 'arta': ([], {'x': 80, 'y': 168, 'kind': 'baa'}, 'B.A.A. Άρτας'),
 'ioannina': ([], {'x': 76, 'y': 135, 'kind': 'baa'}, 'B.A.A. Ιωαννίνων'),
 'preveza': ([], {'x': 68, 'y': 175, 'kind': 'baa'}, 'B.A.A. Πρέβεζας'),
 'igoumenitsa': ([], {'x': 46, 'y': 142, 'kind': 'baa'}, 'B.A.A. Ηγουμενίτσας'),
 'vaa-ton-dimon-levadeon-thivaion-kai-aliartou-thespieon': ([], {'x': 185, 'y': 217, 'kind': 'mixed'}, 'Β.Α.Α. των Δήμων Λεβαδέων, Θηβαίων και Αλιάρτου Θεσπιέων'),
}
for f in sorted(glob.glob('content/programs/*.json')):
    p = json.load(open(f))
    if 'map' in p:
        continue
    r, m, l = M.get(p['slug'], ([], None, None))
    p['map'] = {'regions': r, 'marker': m, 'label': l}
    open(f, 'w').write(json.dumps(p, ensure_ascii=False, indent=2) + '\n')
