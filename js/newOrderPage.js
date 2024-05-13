function newOrderPage(options) {
    var me = this;
    me.data = {};
    

    me.init = async function() {
        console.log('init');
        try {
            let directory = await getDirectory();
            me.data.directory = directory;
            me.populate();
            me.startEventListeners();
        } catch (error) {
            console.log(error);
            alert(error);
        }
    };

    me.populate = function() {
        me.populateTermsOfService();
    };

    me.populateTermsOfService = function() {
        let directory = me.data.directory;
        let meta = directory.meta;
        let termsOfService = meta.termsOfService;
        document.querySelector('a.termsOfService').src = termsOfService;
    };

    me.startEventListeners = function() {
        document.addEventListener('submit', function(e) {
            console.log('form submit');
            e.preventDefault();
            me.save();
        });
    };

    me.save = async function() {
        try {
            let contacts = [];
            const email = document.querySelector('input[name="email"]').value;
            if (email.length > 0) contacts.push(`mailto:${email}`);
            const termsOfServiceAgreed = document.querySelector('input[name="termsOfServiceAgreed"]').checked;
            const keyPair = await generateKeyPair();
            const requestNewAccountResult = await requestNewAccount(contacts, termsOfServiceAgreed, keyPair);

            let identifiers = [];
            const domain = document.querySelector('input[name="domain"]').value;
            const identificationType = document.querySelector('input[name="identification type"]:checked').value;
            identifiers.push({
                type: identificationType,
                value: domain
            });
            const requestNewOrderResult = await requestNewOrder(identifiers, keyPair, requestNewAccountResult.location);

            console.log('result', requestNewOrderResult);
            document.querySelector('body').innerHTML += `<pre>` + JSON.stringify(requestNewOrderResult, null, 2) + `</pre>`;
        } catch (error) {
            console.log(error);
            alert(error.toString());
        }
    };

    me.init();
}
var newOrderPage = new newOrderPage();