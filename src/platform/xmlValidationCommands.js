export function xmlValidationCommands(native) {
  return {
    getXMLContext: request => native('get_xml_context', { request }),
    clearXMLRule: request => native('clear_xml_rule', { request }),
    startXMLValidation: request => native('start_xml_validation', { request }),
    readXMLValidation: request => native('read_xml_validation', { request }),
    cancelXMLValidation: request => native('cancel_xml_validation', { request }),
    finishXMLValidation: request => native('finish_xml_validation', { request }),
    releaseXMLContext: request => native('release_xml_context', { request }),
  };
}
