SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;




CREATE TABLE `POI_PrimoLivello` (
  `id` int NOT NULL,
  `name` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `note` text,
  `descrizione_estesa` text,
  `immagine_url` varchar(255) DEFAULT NULL,
  `lat` decimal(10,7) NOT NULL,
  `lng` decimal(10,7) NOT NULL,
  `created_by` int NOT NULL,
  `date_time` datetime NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;



CREATE TABLE `POI_ProgrammaViaggio` (
  `id` int NOT NULL,
  `user_id` int NOT NULL,
  `data_visita` date NOT NULL,
  `ordine` int NOT NULL,
  `livello_poi` enum('primo','secondo') CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,
  `id_poi` int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;



CREATE TABLE `POI_SecondoLivello` (
  `id` int NOT NULL,
  `name` varchar(100) NOT NULL,
  `type` int NOT NULL,
  `note` text,
  `descrizione_estesa` text,
  `immagine_url` varchar(255) DEFAULT NULL,
  `lat` decimal(10,7) NOT NULL,
  `lng` decimal(10,7) NOT NULL,
  `created_by` int NOT NULL,
  `IDLevel` int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;



CREATE TABLE `POI_Tipologia` (
  `ID` int NOT NULL,
  `tipo` varchar(100) NOT NULL,
  `colore` varchar(7) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `icona` varchar(50) DEFAULT 'fa-solid fa-location-dot'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;



CREATE TABLE `POI_Utenti` (
  `ID` int NOT NULL,
  `User` varchar(50) NOT NULL,
  `Pass` varchar(100) DEFAULT NULL,
  `Ruolo` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;


ALTER TABLE `POI_PrimoLivello`
  ADD PRIMARY KEY (`id`),
  ADD KEY `fk_primo_utente` (`created_by`);

ALTER TABLE `POI_ProgrammaViaggio`
  ADD PRIMARY KEY (`id`),
  ADD KEY `idx_user_data_ordine` (`user_id`,`data_visita`,`ordine`);

ALTER TABLE `POI_SecondoLivello`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `name` (`name`),
  ADD KEY `idx_idlevel` (`IDLevel`),
  ADD KEY `fk_secondo_tipologia` (`type`);

ALTER TABLE `POI_Tipologia`
  ADD PRIMARY KEY (`ID`);

ALTER TABLE `POI_Utenti`
  ADD PRIMARY KEY (`ID`);


ALTER TABLE `POI_PrimoLivello`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

ALTER TABLE `POI_ProgrammaViaggio`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

ALTER TABLE `POI_SecondoLivello`
  MODIFY `id` int NOT NULL AUTO_INCREMENT;

ALTER TABLE `POI_Tipologia`
  MODIFY `ID` int NOT NULL AUTO_INCREMENT;

ALTER TABLE `POI_Utenti`
  MODIFY `ID` int NOT NULL AUTO_INCREMENT;


ALTER TABLE `POI_PrimoLivello`
  ADD CONSTRAINT `fk_primo_utente` FOREIGN KEY (`created_by`) REFERENCES `POI_Utenti` (`ID`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `POI_ProgrammaViaggio`
  ADD CONSTRAINT `fk_prog_utente` FOREIGN KEY (`user_id`) REFERENCES `POI_Utenti` (`ID`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `POI_SecondoLivello`
  ADD CONSTRAINT `fk_secondo_primo` FOREIGN KEY (`IDLevel`) REFERENCES `POI_PrimoLivello` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_secondo_tipologia` FOREIGN KEY (`type`) REFERENCES `POI_Tipologia` (`ID`) ON DELETE RESTRICT ON UPDATE CASCADE;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
