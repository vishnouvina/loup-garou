# Libertés prises et adaptations de règles

Ce document liste les choix qui s’écartent d’une partie physique classique ou qui nécessitaient une décision d’implémentation.

## Application et écrans

1. **Web local plutôt que deux applications natives.** Le Mac exécute un serveur Node et les téléphones ouvrent une page web après scan du QR code. Cela évite l’installation et le passage par l’App Store, mais ce n’est pas une app native.
2. **Console Mac séparée.** `/host`, accessible seulement en loopback, affiche le QR code, gère la clé API et désigne le maître. L’écran maître peut être un téléphone ou un onglet du Mac.
3. **Un seul maître à la fois.** Seul ce client reçoit les URL audio et peut faire avancer la partie. Tous les clients peuvent ajouter des profils et modifier le salon ; seule la phase de salon est modifiable. Pendant une partie, le maître ne peut pas être retiré sans remplacement et le transfert exige un écran destinataire.
4. **Mode passe-téléphone.** Désactivé par défaut. Quand il est activé, le maître reçoit les vues privées de tous les profils et peut saisir leurs actions. C’est le compromis nécessaire pour jouer avec un seul téléphone ; le maître voit donc tous les secrets.
5. **Codes PIN locaux.** Quatre chiffres protègent la revendication d’un profil et évitent les manipulations accidentelles. Ce n’est pas une authentification forte contre une personne malveillante sur le réseau.

## Paquet et rôles uniques

6. **13 joueurs et 15 cartes par défaut.** Deux cartes restent écartées pour le Voleur. Le paquet contient 2 Loups-Garous, 7 Villageois et une carte de chaque rôle spécial : Chasseur, Cupidon, Petite Fille, Sorcière, Voleur et Voyante.
7. **Une seule carte par rôle spécial.** Seuls les Simple Loup-Garou et Simple Villageois peuvent être empilés, jusqu’à 18. Les autres rôles sont limités à 1 dans le salon et à la validation de départ. Lors du chargement d’un ancien salon, les anciennes copies spéciales surnuméraires sont réduites à 1 et converties en Villageois pour préserver la taille du paquet. Une partie déjà commencée doit être redémarrée pour appliquer les nouvelles règles ; le redémarrage normalise aussi le paquet des anciennes sauvegardes hors salon.
8. **Cupidon unique.** Il forme une seule paire lors de la première nuit. Les morts d’amoureux sont résolues récursivement, mais un paquet valide ne permet pas de créer des paires chevauchantes avec plusieurs Cupidons.
9. **Voleur unique.** Lors de la première nuit et seulement s’il existe des cartes écartées, il peut garder son rôle ou échanger contre une carte. Son ancienne carte rejoint les cartes écartées. Sans carte écartée, il conserve son rôle.
10. **Voyante et Sorcière uniques.** La Voyante reçoit une vision par nuit. La Sorcière possède ses deux potions et décide seule de leur usage.

## Nuit

11. **Petite Fille sans mécanique de suspect.** Pendant le vote des loups, elle peut ouvrir et fermer les yeux à tout moment pour voir les votes courants. Chaque vote observé rejoint son historique privé, qui est conservé même si elle ferme les yeux. Il n’y a ni suspect à désigner, ni mort liée à l’espionnage, ni action obligatoire qui bloque la nuit. Les loups peuvent toujours la choisir comme victime ordinaire sans connaître son rôle : la rendre immune afficherait son identité et casserait le secret.
12. **Vote de la meute.** Les loups doivent converger vers la même cible pour avancer automatiquement. En cas d’égalité, le maître choisit parmi les cibles ayant reçu un vote. Un loup ne peut pas cibler un autre loup.
13. **Sorcière unique et cibles limitées.** La guérison ne peut sauver que la cible principale des loups, seule victime nocturne montrée à la Sorcière. Le poison choisit un autre joueur vivant, jamais la Sorcière elle-même ni la personne guérie pendant la même action. Chaque potion n’est utilisable qu’une fois dans la partie. Il n’y a aucun effet lié à la Petite Fille.
14. **Chasseur.** Sa vengeance est demandée après une mort nocturne ou un vote, y compris dans une chaîne d’amoureux. Les nouvelles morts et vengeances sont résolues avant l’aube ou la fin du vote. Le Chasseur peut passer son tir et le maître peut le faire pour un joueur absent.
15. **Pas de minuteurs automatiques.** Les étapes avancent quand toutes les actions requises sont reçues. Le maître peut passer les acteurs qui n’ont pas encore soumis, fermer un vote ou débloquer une égalité de loups. Les actions déjà reçues sont conservées et résolues.

## Maire, votes et victoire

16. **Élection du maire avant la première nuit.** Les rôles sont distribués, puis tous les joueurs votent pour un autre joueur avant le premier sommeil. Le maire est un statut élu, pas une carte et pas un neuvième rôle. En cas d’ex æquo, un seul second tour est organisé entre les candidats concernés. Si ce second tour est également égalitaire, la nuit commence sans maire. Les bulletins individuels restent privés : seuls les compteurs par candidat sont publics. Forcer le dépouillement demande une confirmation affichant le nombre de bulletins.
17. **Pouvoirs du maire limités.** Dans cette version, le vote du maire ne compte pas double et il n’y a pas de succession à sa mort. S’il est éliminé, son statut reste visible sur son profil mais il ne peut plus trancher. Il ne peut pas non plus s’éliminer lui-même lors d’un départage. La meute des loups reste masquée pendant l’élection et apparaît à l’entrée dans la première nuit.
18. **Le maire tranche les égalités du village.** Si le vote du village est ex æquo et que le maire est vivant, seuls les autres candidats concernés lui sont proposés et il choisit la personne éliminée. Sans maire ou si le maire est mort, personne n’est éliminé. Si le maire vivant ne répond pas, le maître peut confirmer un recours explicite « clore sans élimination » ; il ne peut pas choisir une cible à sa place. Le maître peut toujours fermer un vote ordinaire avant que tout le monde ait voté.
19. **Victoire des amoureux prioritaire.** Si les deux seuls survivants sont liés par Cupidon, ils gagnent ensemble, même si l’un est un loup. Sinon, les villageois gagnent quand tous les loups sont morts et les loups gagnent lorsqu’ils atteignent la parité numérique.
20. **Révélation configurable.** Les rôles des morts sont révélés par défaut. Cette option se désactive dans le salon. Tous les rôles sont révélés à la fin de la partie. Lorsqu’elle est désactivée, une vengeance du Chasseur est présentée publiquement comme une « résolution en cours » : seul le joueur concerné voit son action et le maître peut la passer sans révéler le rôle.
21. **Vote global optionnel.** Pendant le vote du village, le maître peut annoncer le résultat décide autour de la table : un joueur vivant ou personne. Ce choix demande une double confirmation et ne nécessite aucun bulletin individuel. Les votes individuels restent disponibles ; s’ils aboutissent à une égalité, le maire doit toujours la départager avant qu’un résultat global puisse être annoncé. Le dépouillement individuel forcé demande également une confirmation avec le nombre de bulletins reçus.

## Narration et contenu

22. **Le LLM ne dirige pas les règles.** Il reformule uniquement des textes publics déjà validés par le moteur. Il ne reçoit aucun rôle privé et ne décide jamais d’une mort, d’un vote ou d’une victoire. Si sa reformulation introduit un rôle absent des faits autorisés, elle est rejetée. Un texte déterministe prend le relais en cas d’erreur.
23. **Une seule sortie audio.** Le TTS génère un MP3 sur le Mac, envoyé seulement au maître. Le navigateur du maître peut utiliser sa voix locale si le TTS est désactivé ou indisponible. Les autres téléphones ne reçoivent pas l’audio.
24. **Textes de cartes originaux.** La page Fandom fournie refusait la lecture automatisée. Les descriptions et illustrations SVG sont donc originales et aucun asset n’a été copié depuis ce site.
25. **Redémarrage = abandon.** Le bouton de redémarrage, réservé au maître et à la console Mac, abandonne la partie en cours et ramène tous les profils au salon. Il demande une confirmation dans l’interface. Le paquet est ensuite ajusté à `nombre de profils + 2 cartes`, en préservant autant que possible la configuration et en garantissant les deux camps.
