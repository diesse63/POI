<?php
header('Content-Type: application/json; charset=utf-8');
ini_set('display_errors', '0');
mysqli_report(MYSQLI_REPORT_OFF);

set_exception_handler(function ($e) {
    http_response_code(500);
    error_log('POI API exception: ' . $e->getMessage());
    echo json_encode(['status' => 'error', 'message' => 'Errore interno del server.', 'debug' => $e->getMessage()]);
    exit;
});
set_error_handler(function ($severity, $message, $file, $line) {
    error_log("POI API error: $message in $file:$line");
    return false;
});
register_shutdown_function(function () {
    $error = error_get_last();
    if ($error && in_array($error['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        http_response_code(500);
        error_log('POI API fatal: ' . $error['message'] . ' in ' . $error['file'] . ':' . $error['line']);
        while (ob_get_level()) ob_end_clean();
        echo json_encode(['status' => 'error', 'message' => 'Errore PHP nel server. Controllare il log Altervista.']);
    }
});

require_once __DIR__ . '/config.php';
$poi_contact_email = $poi_contact_email ?? 'contact@example.invalid';

$conn = new mysqli($db_host, $db_user, $db_pass, $db_name);
if ($conn->connect_errno) {
    http_response_code(500);
    echo json_encode(['status' => 'error', 'message' => 'Connessione database non riuscita.']);
    exit;
}


$rawInput = file_get_contents('php://input');
$input = json_decode($rawInput ?: '{}', true) ?: [];
$conn->set_charset("utf8mb4");

$action = $input['action'] ?? null;

// Helper per verificare se l'utente è admin
function isAdmin($conn, $uid) {
    $stmt = $conn->prepare("SELECT `Ruolo` FROM `POI_Utenti` WHERE `ID`=?");
    if (!$stmt) throw new Exception('Query isAdmin: ' . $conn->error);
    $stmt->bind_param("i", $uid);
    $stmt->execute();
    return $stmt->get_result()->fetch_assoc()['Ruolo'] === 'admin';
}

// Verifica se l'email ha un formato corretto e se il dominio esiste realmente
function isEmailDomainValid($email) {
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) return false;
    $domain = substr(strrchr($email, "@"), 1);
    if (empty($domain)) return false;
    
    // Verifica record MX (specifico per mail), record A (fallback comune) 
    // o risoluzione host (estremo fallback per alcune configurazioni server)
    return checkdnsrr($domain, "MX") || checkdnsrr($domain, "A") || (gethostbyname($domain) !== $domain);
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if ($action === 'login') {
        $u = $input['user']; $p = $input['pass'];
        $stmt = $conn->prepare("SELECT `ID`, `User` AS username, `Pass`, `Ruolo` FROM `POI_Utenti` WHERE `User`=?");
        if (!$stmt) throw new Exception('Query login: ' . $conn->error);
        $stmt->bind_param("s", $u);
        $stmt->execute(); $res = $stmt->get_result();
        if ($res->num_rows === 0) {
            echo json_encode(["status" => "error", "message" => "Username non trovato"]);
        } else {
            $row = $res->fetch_assoc();
            $authenticated = false;
            $rehashNeeded = false;

            if (password_verify($p, $row['Pass'])) {
                $authenticated = true;
                // Verifica se l'hash esistente deve essere aggiornato (es. cambiato costo o algoritmo di default)
                if (password_needs_rehash($row['Pass'], PASSWORD_DEFAULT)) $rehashNeeded = true;
            } elseif ($row['Pass'] === $p) {
                // Fallback per password legacy in chiaro: autentica e forza la migrazione all'hash
                $authenticated = true;
                $rehashNeeded = true;
            }

            if ($authenticated) {
                if ($rehashNeeded) {
                    $newHash = password_hash($p, PASSWORD_DEFAULT);
                    $upd = $conn->prepare("UPDATE POI_Utenti SET Pass=? WHERE ID=?");
                    $upd->bind_param("si", $newHash, $row['ID']);
                    $upd->execute();
                }
                unset($row['Pass']);
                echo json_encode(["status" => "success", "user" => $row]);
            } else {
                echo json_encode(["status" => "error", "message" => "Password errata"]);
            }
        }
        exit;
    }
    if ($action === 'register') {
        $email = $input['email'];
        $pass = $input['pass'] ?? '';

        // 1. Validazione sintattica e verifica esistenza DNS
        if (!isEmailDomainValid($email)) {
            echo json_encode(["status" => "error", "message" => "L'indirizzo email non sembra essere valido o il dominio non esiste."]); exit;
        }

        // 3. Verifica se l'utente esiste già
        $stmt = $conn->prepare("SELECT ID FROM POI_Utenti WHERE User=?");
        $stmt->bind_param("s", $email);
        $stmt->execute();
        if ($stmt->get_result()->num_rows > 0) {
            echo json_encode(["status" => "error", "message" => "Questo indirizzo email è già registrato."]); exit;
        }

        $hashed = !empty($pass) ? password_hash($pass, PASSWORD_DEFAULT) : '';
        $stmt = $conn->prepare("INSERT INTO POI_Utenti (User, Pass, Ruolo) VALUES (?, ?, 'user')");
        $stmt->bind_param("ss", $email, $hashed);
        $stmt->execute();

        // Invio mail di notifica all'amministratore
        $to = "{$poi_contact_email}";
        $subject = "Nuova registrazione POI Manager";
        $message = "Si comunica che un nuovo utente si e' appena registrato alla piattaforma.\n\nEmail: $email\nData: " . date("d/m/Y H:i:s");
        $headers = "From: {$poi_contact_email}";
        @mail($to, $subject, $message, $headers);

        // Invio mail di benvenuto all'utente
        $userSubject = "Benvenuto su POI Manager!";
        
        $passDisplay = !empty($pass) ? $pass : "[Nessuna password impostata]";
        $adminWarning = empty($pass) ? "\n\nMessaggio da {$poi_contact_email}: Hai scelto di non utilizzare una password. Ti consiglio vivamente di impostarne una dal tuo profilo per proteggere i tuoi dati e le tue mappe." : "";

        $userMessage = "Ciao,\n\ngrazie per esserti registrato su POI Manager. Ora puoi iniziare a gestire i tuoi punti di interesse e pianificare i tuoi viaggi.\n\nIl tuo username e': $email\nLa tua password e': $passDisplay$adminWarning\n\nBuon viaggio!\nIl team di POI Manager";

        @mail($email, $userSubject, $userMessage, $headers);

        echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'changePassword') {
        $uid = (int)$input['user_id'];
        $new_pass = $input['new_pass'];

        if (empty($new_pass)) {
            echo json_encode(["status" => "error", "message" => "La password non può essere vuota."]); exit;
        }

        $hashed = password_hash($new_pass, PASSWORD_DEFAULT);
        $stmt = $conn->prepare("UPDATE POI_Utenti SET Pass=? WHERE ID=?");
        $stmt->bind_param("si", $hashed, $uid);
        if ($stmt->execute()) {
            echo json_encode(["status" => "success"]);
        } else {
            echo json_encode(["status" => "error", "message" => "Errore durante l'aggiornamento della password."]);
        }
        exit;
    }
    if ($action === 'addPoi') {
        $stmt = $conn->prepare("INSERT INTO POI_PrimoLivello (name, note, lat, lng, created_by, date_time) VALUES (?, ?, ?, ?, ?, NOW())");
        $stmt->bind_param("ssddi", $input['name'], $input['note'], $input['lat'], $input['lng'], $input['user_id']);
        $stmt->execute(); echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'addPoiSecondo') {
        $stmt = $conn->prepare("INSERT INTO POI_SecondoLivello (name, note, lat, lng, created_by, IDLevel, type) VALUES (?, ?, ?, ?, ?, ?, ?)");
        $stmt->bind_param("ssddiii", $input['name'], $input['note'], $input['lat'], $input['lng'], $input['user_id'], $input['IDLevel'], $input['type']);
        $stmt->execute(); echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'editPoi') {
        $uid = (int)$input['user_id'];
        if ($input['level'] === 'secondo') {
            $stmt = $conn->prepare("UPDATE POI_SecondoLivello SET name=?, note=?, type=?, IDLevel=? WHERE id=? AND created_by=?");
            $stmt->bind_param("ssiiii", $input['name'], $input['note'], $input['type'], $input['IDLevel'], $input['id'], $uid);
        } else {
            $stmt = $conn->prepare("UPDATE POI_PrimoLivello SET name=?, note=? WHERE id=? AND created_by=?");
            $stmt->bind_param("ssii", $input['name'], $input['note'], $input['id'], $uid);
        }
        $stmt->execute(); echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'deletePoi') {
        $uid = (int)$input['user_id'];
        $table = ($input['level'] === 'secondo') ? 'POI_SecondoLivello' : 'POI_PrimoLivello';
        $stmt = $conn->prepare("DELETE FROM $table WHERE id=? AND created_by=?");
        $stmt->bind_param("ii", $input['id'], $uid);
        $stmt->execute();
        echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'updatePoiCoords') {
        $uid = (int)$input['user_id'];
        $table = ($input['level'] === 'secondo') ? 'POI_SecondoLivello' : 'POI_PrimoLivello';
        $stmt = $conn->prepare("UPDATE $table SET lat=?, lng=? WHERE id=? AND created_by=?");
        $stmt->bind_param("ddii", $input['lat'], $input['lng'], $input['id'], $uid);
        $stmt->execute(); echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'addStep') {
        $uid = (int)$input['user_id']; $data = $conn->real_escape_string($input['data']);
        $poiTable = ($input['livello'] === 'secondo') ? 'POI_SecondoLivello' : 'POI_PrimoLivello';
        $poiId = (int)$input['id_poi'];
        $owned = $conn->query("SELECT id FROM $poiTable WHERE id=$poiId AND created_by=$uid LIMIT 1");
        if (!$owned || $owned->num_rows === 0) {
            echo json_encode(["status" => "error", "message" => "POI non appartenente all'utente attivo."]); exit;
        }
        $res = $conn->query("SELECT MAX(ordine) as u FROM POI_ProgrammaViaggio WHERE user_id=$uid AND data_visita='$data'");
        $ord = ($res->fetch_assoc()['u'] ?? 0) + 1;
        $level = $conn->real_escape_string($input['livello']);
        $conn->query("INSERT INTO POI_ProgrammaViaggio (user_id, data_visita, ordine, livello_poi, id_poi) VALUES ($uid, '$data', $ord, '$level', $poiId)");
        echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'reorderSteps') {
        $uid = (int)($input['user_id'] ?? 0);
        foreach ($input['ids'] as $index => $id) {
            $conn->query("UPDATE POI_ProgrammaViaggio SET ordine=".($index+1)." WHERE id=".(int)$id." AND user_id=$uid");
        }
        echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'shiftDates') {
        $uid = (int)$input['user_id']; $old = $input['old_date']; $new = $input['new_date'];
        $diff = (strtotime($new) - strtotime($old)) / 86400;
        $conn->query("UPDATE POI_ProgrammaViaggio SET data_visita = DATE_ADD(data_visita, INTERVAL $diff DAY) WHERE user_id=$uid AND data_visita >= '$old'");
        echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'deleteStep') {
        $uid = (int)($input['user_id'] ?? 0);
        $conn->query("DELETE FROM POI_ProgrammaViaggio WHERE id=".(int)$input['id']." AND user_id=$uid");
        echo json_encode(["status" => "success"]); exit;
    }
    
    // --- GESTIONE UTENTI (ADMIN ONLY) ---
    if ($action === 'saveUser') {
        $uid = (int)($input['user_id'] ?? 0);
        if (!isAdmin($conn, $uid)) {
            echo json_encode(["status" => "error", "message" => "Accesso negato."]); exit;
        }

        $target_id = $input['id'] ?? null;
        $user_name = $input['user_name'];
        $pass = $input['pass'];
        $role = $input['role'];

        // Verifica che l'username/email non sia già in uso da un altro utente
        $checkStmt = $conn->prepare("SELECT ID FROM Utenti WHERE User=? AND ID != ?");
        $tid = $target_id ?? 0;
        $checkStmt->bind_param("si", $user_name, $tid);
        $checkStmt->execute();
        if ($checkStmt->get_result()->num_rows > 0) {
            echo json_encode(["status" => "error", "message" => "Questo indirizzo email è già registrato."]); exit;
        }

        // Enforce email validation anche nel pannello admin se l'username deve essere una mail
        if (!isEmailDomainValid($user_name)) {
            echo json_encode(["status" => "error", "message" => "L'username deve essere un indirizzo email valido ed esistente."]); exit;
        }

        // Password obbligatoria solo per nuovi amministratori
        if (!$target_id && empty($pass) && $role === 'admin') {
            echo json_encode(["status" => "error", "message" => "Password obbligatoria per nuovi amministratori"]); exit;
        }

        if ($target_id) {
            if (!empty($pass)) {
                $hashed = password_hash($pass, PASSWORD_DEFAULT);
                $stmt = $conn->prepare("UPDATE Utenti SET User=?, Pass=?, Ruolo=? WHERE ID=?");
                $stmt->bind_param("sssi", $user_name, $hashed, $role, $target_id);
            } else {
                $stmt = $conn->prepare("UPDATE Utenti SET User=?, Ruolo=? WHERE ID=?");
                $stmt->bind_param("ssi", $user_name, $role, $target_id);
            }
        } else {
            $hashed = password_hash($pass, PASSWORD_DEFAULT);
            $stmt = $conn->prepare("INSERT INTO Utenti (User, Pass, Ruolo) VALUES (?, ?, ?)");
            $stmt->bind_param("sss", $user_name, $hashed, $role);
        }
        $stmt->execute(); echo json_encode(["status" => "success"]); exit;
    }
    if ($action === 'resetPasswordAdmin') {
        $uid = (int)($input['user_id'] ?? 0);
        if (!isAdmin($conn, $uid)) {
            echo json_encode(["status" => "error", "message" => "Accesso negato."]); exit;
        }

        $target_id = (int)$input['id'];
        
        // Recupera l'email dell'utente
        $stmt = $conn->prepare("SELECT User FROM Utenti WHERE ID=?");
        $stmt->bind_param("i", $target_id);
        $stmt->execute();
        $userData = $stmt->get_result()->fetch_assoc();
        
        if (!$userData) {
            echo json_encode(["status" => "error", "message" => "Utente non trovato."]); exit;
        }

        // Genera password casuale di 8 caratteri
        $newPass = bin2hex(random_bytes(4));
        $hashed = password_hash($newPass, PASSWORD_DEFAULT);
        
        $upd = $conn->prepare("UPDATE Utenti SET Pass=? WHERE ID=?");
        $upd->bind_param("si", $hashed, $target_id);
        
        if ($upd->execute()) {
            $to = $userData['User'];
            $subject = "Reset Password - POI Manager";
            $message = "Ciao,\n\nLa tua password per POI Manager e' stata resettata dall'amministratore.\n\nNuova Password: $newPass\n\nTi consigliamo di cambiarla dopo il primo accesso.\n\nSaluti,\nIl Team di POI Manager";
            $headers = "From: {$poi_contact_email}";
            @mail($to, $subject, $message, $headers);
            
            echo json_encode(["status" => "success", "message" => "Password resettata e inviata all'indirizzo $to"]);
        } else {
            echo json_encode(["status" => "error", "message" => "Errore durante il reset."]);
        }
        exit;
    }
    if ($action === 'deleteUser') {
        $uid = (int)($input['user_id'] ?? 0);
        if (!isAdmin($conn, $uid)) {
            echo json_encode(["status" => "error", "message" => "Accesso negato."]); exit;
        }

        $target_id = (int)$input['id'];
        if ($target_id === $uid) {
            echo json_encode(["status" => "error", "message" => "Non puoi eliminare te stesso."]); exit;
        }

        $conn->begin_transaction();
        try {
            // 1. Pulizia ProgrammaViaggio (anche riferimenti di altri utenti a POI di questo utente per coerenza)
            $conn->query("DELETE FROM ProgrammaViaggio WHERE (livello_poi='primo' AND id_poi IN (SELECT id FROM PrimoLivello WHERE created_by=$target_id)) OR (livello_poi='secondo' AND id_poi IN (SELECT id FROM SecondoLivello WHERE created_by=$target_id))");
            
            // 2. ProgrammaViaggio dell'utente (già gestito da CASCADE nel DB, ma rinforzato qui)
            $conn->query("DELETE FROM ProgrammaViaggio WHERE user_id=$target_id");

            // 3. Rimuoviamo i POI di secondo livello legati a Luoghi creati da questo utente
            $conn->query("DELETE FROM SecondoLivello WHERE IDLevel IN (SELECT id FROM PrimoLivello WHERE created_by=$target_id)");
            
            // 4. Rimuoviamo i POI di secondo livello creati direttamente dall'utente
            $conn->query("DELETE FROM SecondoLivello WHERE created_by=$target_id");
            
            // 5. Rimuoviamo i Luoghi (PrimoLivello) creati dall'utente
            $conn->query("DELETE FROM PrimoLivello WHERE created_by=$target_id");
            
            // 6. L'utente stesso
            $conn->query("DELETE FROM Utenti WHERE ID=$target_id");
            
            $conn->commit();
            echo json_encode(["status" => "success"]);
        } catch (Exception $e) {
            $conn->rollback();
            echo json_encode(["status" => "error", "message" => "Errore durante l'eliminazione a cascata."]);
        }
        exit;
    }

    // --- GESTIONE TIPOLOGIE (ADMIN ONLY) ---
    if ($action === 'saveType') {
        $uid = (int)$input['user_id'];
        if (!isAdmin($conn, $uid)) {
            echo json_encode(["status" => "error", "message" => "Accesso negato."]); exit;
        }

        $target_id = $input['id'] ?? null;
        $tipo = $input['tipo'];
        $colore = $input['colore'];
        $icona = $input['icona'];

        if ($target_id) {
            $stmt = $conn->prepare("UPDATE Tipologia SET tipo=?, colore=?, icona=? WHERE ID=?");
            $stmt->bind_param("sssi", $tipo, $colore, $icona, $target_id);
        } else {
            $stmt = $conn->prepare("INSERT INTO Tipologia (tipo, colore, icona) VALUES (?, ?, ?)");
            $stmt->bind_param("sss", $tipo, $colore, $icona);
        }
        $stmt->execute();
        if ($stmt->error) {
            echo json_encode(["status" => "error", "message" => $stmt->error]);
        } else {
            echo json_encode(["status" => "success"]);
        }
        exit;
    }

    if ($action === 'deleteType') {
        $uid = (int)$input['user_id'];
        if (!isAdmin($conn, $uid)) {
            echo json_encode(["status" => "error", "message" => "Accesso negato."]); exit;
        }

        $target_id = (int)$input['id'];

        // Check for associated POIs in SecondoLivello
        $stmt = $conn->prepare("SELECT COUNT(*) FROM SecondoLivello WHERE type = ?");
        $stmt->bind_param("i", $target_id);
        $stmt->execute();
        $count = $stmt->get_result()->fetch_row()[0];

        if ($count > 0) {
            echo json_encode(["status" => "error", "message" => "Impossibile eliminare: tipologia utilizzata da POI di secondo livello."]);
            exit;
        }

        $stmt = $conn->prepare("DELETE FROM Tipologia WHERE ID=?");
        $stmt->bind_param("i", $target_id);
        $stmt->execute();
        if ($stmt->error) {
            echo json_encode(["status" => "error", "message" => $stmt->error]);
        } else {
            echo json_encode(["status" => "success"]);
        }
        exit;
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $uid = (int)($_GET['user_id'] ?? 0);
    $admin = isAdmin($conn, $uid);

    // Ogni utente vede solo i propri dati (Luoghi, POI e Programmi Viaggio) per garantire la privacy
    $where = "created_by=$uid";
    $wherePV = "pv.user_id=$uid";

    $pois = $conn->query("SELECT * FROM POI_PrimoLivello WHERE $where ORDER BY name")->fetch_all(MYSQLI_ASSOC);
    $secondo = $conn->query("SELECT * FROM POI_SecondoLivello WHERE $where ORDER BY name")->fetch_all(MYSQLI_ASSOC);
    $types = $conn->query("SELECT * FROM POI_Tipologia")->fetch_all(MYSQLI_ASSOC);
    $prog = $conn->query("SELECT pv.*, CASE WHEN pv.livello_poi='primo' THEN p.name ELSE s.name END as poi_name, CASE WHEN pv.livello_poi='primo' THEN p.lat ELSE s.lat END as lat, CASE WHEN pv.livello_poi='primo' THEN p.lng ELSE s.lng END as lng FROM POI_ProgrammaViaggio pv LEFT JOIN POI_PrimoLivello p ON pv.id_poi=p.id AND pv.livello_poi='primo' LEFT JOIN POI_SecondoLivello s ON pv.id_poi=s.id AND pv.livello_poi='secondo' WHERE $wherePV ORDER BY pv.data_visita, pv.ordine")->fetch_all(MYSQLI_ASSOC);
    
    $res = ["pois"=>$pois, "secondo"=>$secondo, "tipologie"=>$types, "programma"=>$prog];
    
    if ($admin) {
        $res["utenti"] = $conn->query("SELECT ID, User, Ruolo FROM POI_Utenti ORDER BY User")->fetch_all(MYSQLI_ASSOC);
    }
    
    echo json_encode($res);
}
?>
