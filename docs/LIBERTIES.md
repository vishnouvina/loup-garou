# Libertés prises et adaptations de règles

Ce document liste les choix qui s’écartent d’une partie physique classique ou qui nécessitaient une décision d’implémentation.

## Application et écrans

1. **Web local plutôt que deux applications natives.** Le Mac exécute un serveur Node et les téléphones ouvrent une page web après scan du QR code. Cela évite l’installation et le passage par l’App Store, mais ce n’est pas une app native.
2. **Console Mac séparée.** `/host`, accessible seulement en loopback, affiche le QR code, gère la clé Mistral et désigne le maître. L’écran maître peut être un téléphone ou un onglet du Mac.
3. **Un seul maître à la fois.** Seul ce client reçoit les URL audio et peut faire avancer la partie. Tous les clients peuvent ajouter des profils et modifier le salon ; seule la phase de salon est modifiable.
4. **Mode passe-téléphone.** Désactivé par défaut. Quand il est activé, le maître reçoit les vues privées de tous les profils et peut saisir leurs actions. C’est le compromis nécessaire pour jouer avec un seul téléphone ; le maître voit donc tous les secrets.
5. **Codes PIN locaux.** Quatre chiffres protègent la revendication d’un profil et évitent les manipulations accidentelles. Ce n’est pas une authentification forte contre une personne malveillante sur le réseau.

## Paquet et cartes en double

6. **13 joueurs par défaut, pas 15.** Les 15 cartes demandées sont conservées ; avec 13 profils, deux cartes restent écartées, ce qui donne au Voleur son choix classique. Passer à 15 joueurs ne laisse aucune carte écartée.
7. **Toutes les copies sont actives.** Les deux Cupidons, Voleurs, Sorcières, Voyantes, Petites Filles et Loups jouent réellement, au lieu de transformer les doublons en Villageois.
8. **Cupidons multiples.** Chaque Cupidon forme sa propre paire lors de la première nuit. Les paires peuvent se chevaucher. Les morts d’amoureux sont résolues récursivement, ce qui peut produire une chaîne.
9. **Voleurs multiples.** Ils agissent séquentiellement lors de la première nuit, uniquement s’il existe des cartes écartées. Chacun peut garder son rôle ou échanger contre une carte. L’ancienne carte rejoindra les cartes écartées. Sans carte écartée, le Voleur conserve son rôle.
10. **Voyantes et Sorcières multiples.** Chaque Voyante reçoit sa propre vision. Chaque Sorcière possède ses deux potions et décide indépendamment.

## Nuit

11. **Petite Fille simplifiée.** Pendant le vote des loups, chaque Petite Fille choisit secrètement d’espionner ou non. Chaque loup peut désigner un suspect facultatif. Si au moins un loup désigne une Petite Fille qui espionne effectivement, elle fait partie des morts de la nuit. Les loups ne reçoivent pas de déduction automatique.
12. **Vote de la meute.** Les loups doivent converger vers la même cible pour avancer automatiquement. En cas d’égalité, le maître choisit parmi les cibles ayant reçu un vote. Un loup ne peut pas cibler un autre loup.
13. **Sorcière.** La guérison ne peut sauver que la cible principale des loups, qui est la seule victime nocturne montrée à la Sorcière. Le poison choisit un autre joueur vivant, jamais la Sorcière elle-même ni la personne guérie pendant la même action. Chaque potion n’est utilisable qu’une fois par Sorcière et par partie. La guérison n’annule ni le poison ni une Petite Fille repérée.
14. **Chasseur.** Sa vengeance est demandée après une mort nocturne ou un vote, y compris dans une chaîne d’amoureux. Les nouvelles morts et vengeances sont résolues avant l’aube ou la fin du vote. Le Chasseur peut passer son tir et le maître peut le faire pour un joueur absent.
15. **Pas de minuteurs automatiques.** Les étapes avancent quand toutes les actions requises sont reçues. Le maître peut passer les acteurs qui n’ont pas encore soumis, fermer un vote ou débloquer une égalité. Les actions déjà reçues sont toujours conservées et résolues. Cela évite qu’un téléphone en veille fasse perdre la partie.

## Vote et victoire

16. **Égalité au vote du village : personne n’est éliminé.** Le maître peut aussi fermer le vote avant que tout le monde ait voté ; les bulletins reçus sont alors comptés.
17. **Victoire des amoureux prioritaire.** Si les deux seuls survivants sont liés par Cupidon, ils gagnent ensemble, même si l’un est un loup. Sinon, les villageois gagnent quand tous les loups sont morts et les loups gagnent lorsqu’ils atteignent la parité numérique.
18. **Révélation configurable.** Les rôles des morts sont révélés par défaut. Cette option se désactive dans le salon. Tous les rôles sont révélés à la fin de la partie.

## Narration et contenu

19. **Le LLM ne dirige pas les règles.** Mistral reformule uniquement des textes publics déjà validés par le moteur. Il ne reçoit aucun rôle privé et ne décide jamais d’une mort, d’un vote ou d’une victoire. Si sa reformulation introduit un rôle absent des faits autorisés, elle est rejetée. Un texte déterministe prend le relais en cas d’erreur.
20. **Une seule sortie audio.** Mistral TTS génère un MP3 sur le Mac, envoyé seulement au maître. Le navigateur du maître peut utiliser sa voix locale si le TTS est désactivé ou indisponible. Les autres téléphones ne reçoivent pas l’audio.
21. **Textes de cartes originaux.** La page Fandom fournie refusait la lecture automatisée. Les descriptions et illustrations SVG sont donc originales et aucun asset n’a été copié depuis ce site.
22. **Redémarrage = abandon.** Le bouton de redémarrage, réservé au maître et à la console Mac, abandonne la partie en cours et ramène tous les profils au salon. Il demande une confirmation dans l’interface.
